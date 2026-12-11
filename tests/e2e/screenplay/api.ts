import { Ability, Interaction, Question, Task, type Answerable, type AnswersQuestions, type UsesAbilities } from "@serenity-js/core";
import { BrowseTheWeb } from "@serenity-js/web";
import { nativePage } from "./browser";

interface SavedChanges {
  data?: Record<string, unknown>;
  children: { operations: { data: Record<string, unknown> }[] }[];
}

export class InspectPlaygroundRequests extends Ability {
  headers: Record<string, string> = {};
  savedChanges?: SavedChanges;
  lastResponse?: { status: number };
}

export const observePlaygroundRequests = () =>
  Interaction.where("#actor observes playground requests", async (actor) => {
    const observation = InspectPlaygroundRequests.as(actor);
    (await nativePage(actor)).on("request", (request) => {
      if (request.url().endsWith("/model") && request.method() === "GET") {
        const headers = request.headers();
        observation.headers = Object.fromEntries(
          ["x-playground-session", "x-playground-scenario", "x-playground-identity"]
            .map(name => [name, headers[name]]),
        );
      }
      if (request.url().endsWith("/entities/projects/save")) {
        observation.savedChanges = request.postDataJSON();
      }
    });
  });

export const sessionHeaders = () => Question.about("session request headers", actor =>
  InspectPlaygroundRequests.as(actor).headers);

export const savedChanges = () => Question.about("last saved project changes", (actor) => {
  const changes = InspectPlaygroundRequests.as(actor).savedChanges;
  if (!changes) throw new Error("Save a project before inspecting the request body");
  return changes;
});

const request = async (
  actor: AnswersQuestions & UsesAbilities,
  path: string,
  method = "GET",
  data?: unknown,
) => {
  const page = await BrowseTheWeb.as(actor).currentPage();
  return page.executeScript(async (options: {
    path: string;
    method: string;
    data: unknown;
    headers: Record<string, string>;
  }) => {
    const response = await fetch(`/api/casl-playground${options.path}`, {
      method: options.method,
      headers: { ...options.headers, "content-type": "application/json" },
      ...(options.data === undefined ? {} : { body: JSON.stringify(options.data) }),
    });
    return {
      status: response.status,
      type: response.headers.get("content-type"),
      disposition: response.headers.get("content-disposition"),
      text: await response.text(),
    };
  }, { path, method, data, headers: InspectPlaygroundRequests.as(actor).headers });
};

export const apiRequest = (path: string) =>
  Question.about(`GET ${path} response`, actor => request(actor, path));

export const attemptToDeleteUser = (id: string) =>
  Interaction.where(`#actor attempts to delete built-in user ${id}`, async (actor) => {
    const key = encodeURIComponent(JSON.stringify({ id }));
    InspectPlaygroundRequests.as(actor).lastResponse = await request(
      actor,
      `/entities/users/${key}`,
      "DELETE",
    );
  });

export const deletionStatus = () => Question.about("user deletion response status", (actor) => {
  const response = InspectPlaygroundRequests.as(actor).lastResponse;
  if (!response) throw new Error("Attempt to delete a user before checking its response");
  return response.status;
});

export const writeApi = (path: string, data: Answerable<unknown>) =>
  Interaction.where(`#actor configures ${path}`, async (actor) => {
    const response = await request(
      actor,
      path,
      "PUT",
      await actor.answer(data),
    );
    if (response.status !== 200) throw new Error(`${path}: ${response.status} ${response.text}`);
  });

export const saveAbility = (source: string) =>
  Task.where(
    "#actor saves the authorization policy",
    writeApi("/ability", { source }),
  );

export const allowMembershipManagement = () => saveAbility(`import { AbilityBuilder, createMongoAbility } from '@casl/ability';\nexport function rulesFor(user) {
  const { can, build } = new AbilityBuilder(createMongoAbility);
  can('read', 'all');
  can('manage', 'ProjectMembership');
  return build();
}`);

export const restrictMembershipManagement = () => saveAbility(`import { AbilityBuilder, createMongoAbility } from '@casl/ability';\nexport function rulesFor(user) {
  const { can, build } = new AbilityBuilder(createMongoAbility);
  can('read', 'Project'); can('read', 'ProjectMembership');
  can('update', 'ProjectMembership', { userId: 'alice' });
  can('read', 'User', { id: 'maya' });
  return build();
}`);

export const useCustomEnums = () => Task.where(
  "#actor configures role and tenant labels",
  saveAbility(`import { AbilityBuilder, createMongoAbility } from '@casl/ability';\nexport function rulesFor(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);
    can('manage', 'User'); return build();
  }`),
  writeApi("/model", {
    sql: `CREATE TYPE role AS ENUM ('reader', 'editor');
CREATE TYPE tenant AS ENUM ('east', 'west');
CREATE TABLE teams (code TEXT PRIMARY KEY, name TEXT NOT NULL);`,
    seeds: {
      users: [{ id: "alice", name: "Alice", role: "reader", tenantId: "east" }],
      teams: [{ code: "core", name: "Core" }],
    },
  }),
);

export const useRecursiveReferences = () => Task.where(
  "#actor configures recursive references",
  saveAbility(`import { AbilityBuilder, createMongoAbility } from '@casl/ability';\nexport function rulesFor(user) {
    const { can, build } = new AbilityBuilder(createMongoAbility);
    can('manage', 'all'); return build();
  }`),
  writeApi("/model", apiRequest("/model").as((response) => {
    if (response.status !== 200) throw new Error(response.text);
    const model = JSON.parse(response.text) as { sql: string; seeds: string };
    return {
      sql: `${model.sql}
        CREATE TABLE notes (code text primary key, source text references projects(id), target text references projects(id));
        CREATE TABLE audit_entries (code text primary key, "projectId" text, "userId" text,
          previous text references audit_entries(code),
          foreign key ("projectId", "userId") references project_memberships("projectId", "userId"));
        ALTER TABLE project_memberships ADD audit text references audit_entries(code);
        COMMENT ON TABLE projects IS '@embed(project_memberships as members, notes as notes)';
        COMMENT ON TABLE project_memberships IS '@embed(audit_entries as history)';
        COMMENT ON TABLE audit_entries IS '@embed(project_memberships as memberships, audit_entries as recursive)';`,
      seeds: {
        ...JSON.parse(model.seeds),
        audit_entries: [{ code: "entry", projectId: "atlas", userId: "alice" }],
        notes: [{ code: "note", source: "atlas", target: "atlas" }],
      },
    };
  })),
);

export const enableUserMembershipForms = () => Task.where(
  "#actor declares membership forms on users",
  writeApi("/model", apiRequest("/model").as((response) => {
    if (response.status !== 200) throw new Error(response.text);
    const model = JSON.parse(response.text) as { sql: string; seeds: string };
    return {
      sql: `${model.sql}\nCOMMENT ON TABLE users IS '@embed(project_memberships as memberships)';`,
      seeds: JSON.parse(model.seeds),
    };
  })),
);
