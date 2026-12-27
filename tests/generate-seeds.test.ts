import { resultValue } from "./result-value";
import { faker } from "@faker-js/faker/locale/en";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generateSeeds } from "../src/api/infrastructure/seeds/generate-seeds";
import { findEntitySchema } from "../src/api/infrastructure/repositories/entity-schema-repository";
import {
  applySeeds,
  createPostgresDb,
  postgresDefaultSql,
} from "../src/api/infrastructure/db/postgres-schema";

describe("Seed generation", () => {
  beforeEach(() => {
    faker.seed(42);
  });
  afterEach(() => {
    faker.seed();
  });

  it("generates unique membership pairs that reference existing seed records", async () => {
    const db = resultValue(await createPostgresDb(postgresDefaultSql, {}));
    try {
      const seeds = resultValue(await generateSeeds(resultValue(await findEntitySchema(db))));
      const rows = seeds.project_memberships;
      expect(rows.length).toBeGreaterThanOrEqual(3);
      expect(new Set(rows.map(row => JSON.stringify([row.projectId, row.userId]))).size)
        .toBe(rows.length);
      for (const row of rows) {
        expect(seeds.projects.some(record => record.id === row.projectId)).toBe(true);
        expect(seeds.users.some(user => user.id === row.userId)).toBe(true);
      }
      resultValue(await applySeeds(db, seeds));
      expect((await db.query("SELECT * FROM project_memberships")).rows)
        .toHaveLength(seeds.project_memberships.length);
    }
    finally {
      await db.close();
    }
  });

  it("limits rows to available primary and unique key combinations", async () => {
    const db = resultValue(await createPostgresDb(`
      CREATE TYPE flag AS ENUM ('on', 'off');
      CREATE TABLE flags (code flag PRIMARY KEY);
      CREATE TABLE profiles (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        alias TEXT NOT NULL UNIQUE DEFAULT 'profile',
        "userId" TEXT NOT NULL UNIQUE REFERENCES users(id)
      );
    `, {}));
    try {
      const seeds = resultValue(await generateSeeds(resultValue(await findEntitySchema(db))));
      expect(seeds.flags).toHaveLength(2);
      expect(new Set(seeds.flags.map(row => row.code))).toEqual(new Set(["on", "off"]));
      expect(seeds.profiles.length).toBeGreaterThanOrEqual(3);
      expect(seeds.profiles.length).toBeLessThanOrEqual(seeds.users.length);
      expect(new Set(seeds.profiles.map(row => row.userId)).size).toBe(seeds.profiles.length);
      expect(new Set(seeds.profiles.map(row => row.alias)).size).toBe(seeds.profiles.length);
      resultValue(await applySeeds(db, seeds));
    }
    finally {
      await db.close();
    }
  });

  it("generates location codes, coordinates, and ordered dates regardless of column order", async () => {
    const db = resultValue(await createPostgresDb(`
      CREATE TABLE events (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        updated TIMESTAMPTZ NOT NULL,
        published_on DATE NOT NULL,
        "endDate" DATE NOT NULL,
        country_code CHAR(2) NOT NULL,
        "countryCode" CHAR(3) NOT NULL,
        currency_code CHAR(3) NOT NULL,
        time_zone TEXT NOT NULL,
        latitude NUMERIC(8, 5) NOT NULL,
        longitude DOUBLE PRECISION NOT NULL,
        lat INTEGER NOT NULL,
        lng TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        created_date TEXT NOT NULL,
        published TIMESTAMPTZ NOT NULL,
        start_date DATE NOT NULL,
        start TIMESTAMPTZ NOT NULL,
        "end" TIMESTAMPTZ NOT NULL,
        CHECK (updated >= created_at),
        CHECK (published_on >= created_at::date AND published_on <= updated::date),
        CHECK (published >= created_at AND published <= updated),
        CHECK ("endDate" >= start_date),
        CHECK ("end" >= start)
      );
    `, {}));
    try {
      const seeds = resultValue(await generateSeeds(resultValue(await findEntitySchema(db))));
      const row = seeds.events[0];
      expect(row.country_code).toMatch(/^[A-Z]{2}$/);
      expect(row.countryCode).toMatch(/^[A-Z]{3}$/);
      expect(row.currency_code).toMatch(/^[A-Z]{3}$/);
      expect(() => new Intl.DateTimeFormat("en", { timeZone: String(row.time_zone) }))
        .not.toThrow();
      for (const [field, bound] of [["latitude", 90], ["longitude", 180], ["lat", 90], ["lng", 180]] as const) {
        expect(Number(row[field])).toBeGreaterThanOrEqual(-bound);
        expect(Number(row[field])).toBeLessThanOrEqual(bound);
      }
      expect(Number.isInteger(row.lat)).toBe(true);
      expect(row.created_date).toBe(row.created_at);
      const timestamp = (field: string) => new Date(String(row[field])).getTime();
      expect(timestamp("created_at")).toBeLessThanOrEqual(timestamp("published"));
      expect(timestamp("published")).toBeLessThanOrEqual(timestamp("updated"));
      expect(timestamp("created_at")).toBeLessThan(Date.now());
      expect(timestamp("updated")).toBeLessThanOrEqual(Date.now());
      expect(timestamp("start")).toBeLessThanOrEqual(timestamp("end"));
      expect(timestamp("start_date")).toBeLessThanOrEqual(timestamp("endDate"));
      resultValue(await applySeeds(db, seeds));
      expect((await db.query("SELECT id FROM events")).rows).toHaveLength(seeds.events.length);
    }
    finally {
      await db.close();
    }
  });

  it("uses column names and SQL types to generate insertable samples", async () => {
    const db = resultValue(await createPostgresDb(`
      ALTER TABLE users ADD COLUMN email TEXT NOT NULL;
      CREATE TABLE samples (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        first_name TEXT NOT NULL,
        "phoneNumber" TEXT NOT NULL,
        website TEXT,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        code VARCHAR(3) NOT NULL,
        age INTEGER NOT NULL,
        price NUMERIC(6, 2) NOT NULL,
        ratio NUMERIC(2, 2) NOT NULL,
        total BIGINT NOT NULL,
        enabled BOOLEAN NOT NULL,
        birthday DATE NOT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL,
        appointment TIME NOT NULL,
        token UUID NOT NULL,
        metadata JSONB NOT NULL,
        tags TEXT[] NOT NULL,
        counters INTEGER[] NOT NULL,
        bytes BYTEA NOT NULL,
        network INET NOT NULL,
        duration INTERVAL NOT NULL,
        flags BIT(3) NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
        miscellaneous TEXT NOT NULL,
        server_default TEXT NOT NULL DEFAULT 'retained'
      );
    `, {}));
    try {
      const seeds = resultValue(await generateSeeds(resultValue(await findEntitySchema(db))));
      const row = seeds.samples[0];
      for (const user of seeds.users)
        expect(user.email).toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
      expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(row.first_name).toEqual(expect.any(String));
      expect(row.phoneNumber).toMatch(/\d/);
      expect(row.website).toMatch(/^https?:\/\//);
      expect(row.code).toHaveLength(3);
      expect(row.age).toBeGreaterThanOrEqual(18);
      expect(row.age).toBeLessThanOrEqual(90);
      expect(row.price).toEqual(expect.any(Number));
      expect(row.ratio).toBeLessThan(1);
      expect(row.enabled).toEqual(expect.any(Boolean));
      expect(row.birthday).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(row.metadata).toHaveProperty("label");
      expect(["active", "archived"]).toContain(row.status);
      expect(row).not.toHaveProperty("server_default");
      resultValue(await applySeeds(db, JSON.parse(JSON.stringify(seeds))));
      const stored = (await db.query("SELECT * FROM samples")).rows[0];
      expect(stored).toMatchObject({
        enabled: row.enabled,
        code: row.code,
        metadata: row.metadata,
        tags: row.tags,
        counters: row.counters,
        server_default: "retained",
      });
    }
    finally {
      await db.close();
    }
  });

  it("copies real keys for composite, defaulted, and self references", async () => {
    const db = resultValue(await createPostgresDb(`
      CREATE TABLE parents (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        code TEXT NOT NULL DEFAULT 'server-code',
        region TEXT NOT NULL,
        UNIQUE (code, region)
      );
      CREATE TABLE children (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        "parentId" TEXT NOT NULL REFERENCES parents(id),
        code TEXT NOT NULL,
        region TEXT NOT NULL,
        FOREIGN KEY (code, region) REFERENCES parents(code, region)
      );
      CREATE TABLE nodes (
        id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        "parentId" TEXT NOT NULL REFERENCES nodes(id)
      );
    `, {}));
    try {
      const seeds = resultValue(await generateSeeds(resultValue(await findEntitySchema(db))));
      for (const child of seeds.children) {
        expect(seeds.parents.some(parent => parent.id === child.parentId)).toBe(true);
        expect(seeds.parents.some(parent =>
          parent.code === child.code && parent.region === child.region)).toBe(true);
      }
      for (const parent of seeds.parents) expect(parent.code).toEqual(expect.any(String));
      for (const node of seeds.nodes) expect(node.parentId).toBe(node.id);
      resultValue(await applySeeds(db, seeds));
      expect((await db.query(`
        SELECT children.id FROM children
          JOIN parents owner ON children."parentId" = owner.id
          JOIN parents related ON children.code = related.code AND children.region = related.region
      `)).rows).toHaveLength(seeds.children.length);
    }
    finally {
      await db.close();
    }
  });
});
