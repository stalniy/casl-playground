import { equals, includes, not } from "@serenity-js/assertions";
import { Task, Wait } from "@serenity-js/core";
import {
  By,
  Click,
  PageElement,
  Select,
  Scroll,
  Text,
  Value,
  isVisible,
} from "@serenity-js/web";

export class RecordForm {
  private dialog = () => PageElement.located(By.role("dialog"))
    .of(PageElement.located(By.css("casl-dynamic-app"))).describedAs("record form");

  private group = (name: string) => this.dialog().element(By.role("group", { name, exact: true }));
  private button = (name: string) => this.dialog().element(By.role("button", { name, exact: true }));
  private field = (name: string, group?: string) => (group ? this.group(group) : this.dialog())
    .element(By.role("combobox", { name }));

  open = (record: string, entity: string) => Task.where(
    `#actor edits ${record}`,
    Click.on(PageElement.located(By.css("casl-dynamic-app"))
      .elements(By.css("tbody tr")).where(Text, includes(record)).first()
      .element(By.role("button", { name: `Edit ${entity}`, exact: true }))),
    Wait.until(this.dialog(), isVisible()),
  );

  visible = () => this.dialog();
  nameField = () => this.dialog().element(By.role("textbox", { name: "name", exact: true }));
  relation = (name: string, group?: string) => this.field(name, group);
  relationValue = (name: string, group?: string) => Value.of(this.field(name, group));
  fieldValue = (name: string) => Value.of(this.field(name));
  options = (name: string) => this.field(name).elements(By.css("option")).eachMappedTo(Text);
  section = (name: string) => this.group(name);
  reviewSection = (name: string) => Task.where(
    `#actor reviews ${name}`,
    Scroll.to(this.group(name)),
    Wait.until(this.group(name), isVisible()),
  );

  sectionCount = (name: string) => this.dialog()
    .elements(By.role("group", { name, exact: true })).count();

  multiSelectCount = () => this.dialog().elements(By.css("select[multiple]")).count();
  embeddedRecordCount = () => this.dialog().elements(By.css(".embedded-record")).count();
  error = () => Text.of(this.dialog().element(By.role("alert")));
  addAction = (entity: string) => this.button(`Add ${entity}`);
  removeAction = (entity: string) => this.button(`Remove ${entity}`);

  choose = (name: string, value: string, group?: string) =>
    Task.where(
      `#actor chooses ${value} for ${name}`,
      Select.value(value).from(this.field(name, group)),
    );

  add = (entity: string) => Task.where(
    `#actor adds a ${entity}`,
    Click.on(this.addAction(entity)),
    Scroll.to(this.group(`New ${entity}`)),
    Wait.until(this.group(`New ${entity}`), isVisible()),
  );

  cancel = () => Task.where(
    "#actor cancels the draft",
    Click.on(this.button("Cancel")),
    Wait.until(this.dialog(), not(isVisible())),
  );

  save = () => Task.where(
    "#actor saves the record",
    Click.on(this.button("Save")),
    Wait.until(this.dialog(), not(isVisible())),
  );

  saveDuplicate = () => Task.where(
    "#actor attempts to save a duplicate membership",
    Click.on(this.button("Save")),
    Wait.until(this.error(), includes("duplicate key")),
  );

  enclosingProject = () => this.group("New ProjectMembership")
    .element(By.role("combobox", { name: "projectId → Project (enclosing parent)", exact: true }));

  enclosingProjectValue = () => Value.of(this.enclosingProject());

  membershipProject = () => this.group("memberships")
    .elements(By.role("combobox", { name: "projectId → Project", exact: true })).first();

  changeMembershipRole = (projectId: string, role: string) =>
    Task.where(
      `#actor changes the ${projectId} membership role to ${role}`,
      Select.value(role).from(this.group("memberships").elements(By.css(".embedded-record"))
        .where(Value.of(PageElement.located(By.role("combobox", {
          name: "projectId → Project",
          exact: true,
        }))), equals(JSON.stringify([projectId])))
        .first().element(By.role("combobox", { name: "role", exact: true }))),
    );

  membershipRoleCount = (role: string) => this.dialog()
    .elements(By.css(".embedded-record"))
    .where(Value.of(PageElement.located(By.role("combobox", { name: "role", exact: true }))), equals(role)).count();

  removeLastMembership = () => Task.where(
    "#actor removes the last membership",
    Click.on(this.dialog().elements(By.css(".embedded-record")).last()
      .element(By.role("button", { name: "Remove ProjectMembership", exact: true }))),
  );
}

export const recordForm = new RecordForm();
