import type { Faker } from "@faker-js/faker";
import type { Column, EntityTypeMetadata } from "../../../app/domain";

type DateHint = "created" | "updated" | "published" | "start" | "end";
interface SeedContext {
  dates?: Record<DateHint, Date>;
}

export function dateHint(name: string): DateHint | undefined {
  const normalized = name.replace(/[^a-z]/gi, "").toLowerCase();
  const match = normalized.match(/^(created|updated|published|start|end)(?:at|on|date|time)?$/);
  return match?.[1] as DateHint | undefined;
}

export function genColumnValue(
  column: Column,
  entity: EntityTypeMetadata,
  faker: Faker,
  context: SeedContext = {},
): unknown {
  const type = column.type.toLowerCase();
  const name = column.name.replace(/[^a-z0-9]/gi, "").toLowerCase();
  if (type.endsWith("[]")) {
    const value = genColumnValue({ ...column, type: type.slice(0, -2) }, entity, faker, context);
    return [value];
  }
  if (/^(smallint|integer|bigint|int[248]?|smallserial|serial|bigserial)$/.test(type)) {
    if (name === "age") return faker.number.int({ min: 18, max: 90 });
    if (/^(latitude|lat)$/.test(name)) return faker.number.int({ min: -90, max: 90 });
    if (/^(longitude|lon|lng)$/.test(name)) return faker.number.int({ min: -180, max: 180 });
    return faker.number.int({ min: 1, max: 100 });
  }
  if (/^(numeric|decimal|real|double precision|float)/.test(type)) {
    const precision = type.match(/\((\d+)(?:,\s*(\d+))?\)/);
    const scale = precision ? Number(precision[2] ?? 0) : 2;
    const step = 10 ** -scale;
    const max = precision ? Math.min(100, 10 ** (Number(precision[1]) - scale) - step) : 100;
    const coordinateMax = precision ? 10 ** (Number(precision[1]) - scale) - step : Infinity;
    const coordinatePrecision = precision ? Math.min(scale, 6) : 6;
    if (/^(latitude|lat)$/.test(name)) {
      const bound = Math.min(90, coordinateMax);
      return faker.location.latitude({ min: -bound, max: bound, precision: coordinatePrecision });
    }
    if (/^(longitude|lon|lng)$/.test(name)) {
      const bound = Math.min(180, coordinateMax);
      return faker.location.longitude({ min: -bound, max: bound, precision: coordinatePrecision });
    }
    return faker.number.float({ min: 0, max, multipleOf: step });
  }
  if (/^bool/.test(type)) return faker.datatype.boolean();
  if (type === "uuid") return faker.string.uuid();
  const hint = dateHint(column.name);
  const date = () => hint ? relatedDates(context, faker)[hint] : faker.date.past();
  if (type === "date") return date().toISOString().slice(0, 10);
  if (/^timestamp/.test(type)) return date().toISOString();
  if (/^time\b/.test(type)) return faker.date.past().toISOString().slice(11, 23);
  if (/^jsonb?$/.test(type)) return { label: faker.lorem.words(3) };
  if (type === "bytea") return `\\x${faker.string.hexadecimal({ length: 16, prefix: "" })}`;
  if (type === "inet") return faker.internet.ipv4();
  if (type === "cidr") return `${faker.internet.ipv4()}/32`;
  if (type === "macaddr") return faker.internet.mac();
  if (type === "interval") return `${faker.number.int({ min: 1, max: 30 })} days`;
  if (type === "money") return faker.finance.amount();
  if (/^bit/.test(type)) {
    const length = Number(type.match(/\((\d+)\)/)?.[1] ?? 1);
    return faker.string.binary({ length, prefix: "" });
  }
  const length = type.match(/^(?:character varying|varchar|character|char)\((\d+)\)$/);
  const value = hint
    ? date().toISOString()
    : name === "countrycode"
      ? faker.location.countryCode(length?.[1] === "3" ? "alpha-3" : "alpha-2")
      : textValue(name, entity, faker);
  return length ? value.slice(0, Number(length[1])) : value;
}

function relatedDates(context: SeedContext, faker: Faker) {
  if (!context.dates) {
    const now = new Date();
    const day = 24 * 60 * 60 * 1000;
    const created = faker.date.between({
      from: now.getTime() - 365 * day,
      to: now.getTime() - 7 * day,
    });
    const published = faker.date.between({
      from: created.getTime() + day,
      to: now.getTime() - 2 * day,
    });
    const updated = faker.date.between({ from: published.getTime() + day, to: now });
    const start = faker.date.soon({ days: 30, refDate: now });
    const end = faker.date.soon({ days: 30, refDate: start.getTime() + day });
    context.dates = { created, published, updated, start, end };
  }
  return context.dates;
}

function textValue(name: string, entity: EntityTypeMetadata, faker: Faker) {
  if (name === "id" || name.endsWith("id") || name === "uuid") return faker.string.uuid();
  if (/email/.test(name)) return faker.internet.email();
  if (/^(firstname|givenname)$/.test(name)) return faker.person.firstName();
  if (/^(lastname|surname|familyname)$/.test(name)) return faker.person.lastName();
  if (/^(username|login|handle)$/.test(name)) return faker.internet.username();
  if (/^(fullname|displayname)$/.test(name)) return faker.person.fullName();
  if (name === "name") {
    return /user|person|people|contact|customer|author/i.test(entity.table)
      ? faker.person.fullName()
      : faker.company.name();
  }
  if (/phone|mobile|telephone/.test(name)) return faker.phone.number();
  if (/^(company|companyname|organization|organizationname)$/.test(name))
    return faker.company.name();
  if (/^(jobtitle|occupation)$/.test(name)) return faker.person.jobTitle();
  if (/^(title|subject)$/.test(name)) return faker.lorem.words(3);
  if (/^(description|summary|body|content|notes|bio)$/.test(name)) return faker.lorem.sentence();
  if (/^(url|website|homepage|avatar|avatarurl|imageurl)$/.test(name))
    return faker.internet.url();
  if (/^(address|street|streetaddress|addressline1)$/.test(name))
    return faker.location.streetAddress();
  if (name === "city") return faker.location.city();
  if (/^(state|province)$/.test(name)) return faker.location.state();
  if (name === "country") return faker.location.country();
  if (/^(latitude|lat)$/.test(name)) return String(faker.location.latitude());
  if (/^(longitude|lon|lng)$/.test(name)) return String(faker.location.longitude());
  if (name === "timezone") return faker.location.timeZone();
  if (/^(zipcode|postalcode|zip)$/.test(name)) return faker.location.zipCode();
  if (/^(currency|currencycode)$/.test(name)) return faker.finance.currencyCode();
  if (/^(code|sku)$/.test(name)) return faker.string.alphanumeric(8);
  if (name === "slug") return faker.lorem.slug(3);
  return faker.lorem.word();
}
