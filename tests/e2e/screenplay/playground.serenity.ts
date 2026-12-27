import { equals, includes } from "@serenity-js/assertions";
import { Duration, Interaction, Task, Wait } from "@serenity-js/core";
import {
  Attribute,
  By,
  Click,
  ExecuteScript,
  Navigate,
  PageElement,
  Select,
  Text,
  Value,
  isVisible,
} from "@serenity-js/web";
import { browserState, elementState, nativePage } from "./browser";

export class Playground {
  constructor(private readonly session?: string) {}

  private root = () => PageElement.located(By.css(this.session
    ? `casl-playground[session="${this.session}"]`
    : "casl-playground")).describedAs("playground");

  private control = (name: string) =>
    PageElement.located(By.role("combobox", { name, exact: true })).of(this.root());

  private button = (name: string) =>
    PageElement.located(By.role("button", { name, exact: true })).of(this.root());

  private navigation = () =>
    PageElement.located(By.css(".dynamic-nav")).of(this.root());

  private table = () => PageElement.located(By.css(".dynamic-table")).of(this.root());

  open = (path = "/") => Task.where(
    "#actor opens the playground",
    Navigate.to(path),
    Wait.upTo(Duration.ofSeconds(15)).until(this.records(), includes("Atlas API")),
  );

  recordReadyTime = () => Interaction.where("#actor records when the playground is ready", async (actor) => {
    await (await nativePage(actor)).addInitScript(() => {
      window.addEventListener("casl-ready", () => performance.mark("playground-ready"), { once: true });
    });
  });

  readyTime = () => browserState("playground ready time", () =>
    performance.getEntriesByName("playground-ready")[0].startTime);

  recordSettingsTime = () => ExecuteScript.sync(() => performance.mark("open-settings"));

  settingsTime = () => browserState("settings opening time", () =>
    performance.getEntriesByName("open-settings")[0].startTime);

  records = () => Text.of(this.table());
  workerStatus = () => this.root().element(By.role("status", { name: "Service Worker active" }));
  createAction = (entity: string) => this.button(`New ${entity}`);
  entities = () => Text.of(this.navigation());
  theme = () => Attribute.called("theme").of(this.root());
  scenario = () => Attribute.called("scenario").of(this.root());
  selectedScenario = () => Value.of(this.control("Scenario"));
  sessionName = () => elementState(
    "playground session",
    this.root(),
    element => (element as HTMLElement & { session: string }).session,
  );

  chooseTheme = (theme: string) => Task.where(
    `#actor chooses the ${theme} theme`,
    Select.value(theme).from(this.control("Theme")),
    Wait.until(this.theme(), equals(theme)),
  );

  chooseScenario = (scenario: string) => Task.where(
    `#actor chooses scenario ${scenario}`,
    Select.value(scenario).from(this.control("Scenario")),
  );

  chooseAnotherIdentity = () => Task.where(
    "#actor chooses another identity",
    Select.value(this.control("Current user").elements(By.css("option")).nth(1)
      .attribute("value")).from(this.control("Current user")),
  );

  chooseIdentity = (identity: string) => Task.where(
    `#actor chooses the ${identity} identity`,
    Select.value(identity).from(this.control("Current user")),
    Wait.until(Value.of(this.control("Current user")), equals(identity)),
  );

  changeSession = (session: string) => Task.where(
    `#actor changes the session to ${session}`,
    ExecuteScript.sync((element: HTMLElement & { session: string }, value: string) => {
      element.session = value;
    }).withArguments(this.root(), session),
  );

  resetSession = () => Task.where(
    "#actor resets the session",
    Click.on(this.button("Reset session")),
    Click.on(this.button("Confirm reset")),
  );

  showSchema = () => Task.where(
    "#actor opens Schema & Seeds",
    Click.on(this.button("Schema & Seeds")),
    Wait.until(this.root().elements(By.css("casl-schema-seeds .schema-label")).first(), isVisible()),
  );

  schemaDescription = () => Text.of(
    this.root().elements(By.css("casl-schema-seeds .schema-label")).first(),
  );

  showSettings = () => Task.where(
    "#actor opens settings",
    Click.on(this.button("Settings")),
    Wait.until(this.button("Schema & Seeds"), isVisible()),
  );

  showApplication = () => Task.where(
    "#actor opens the application",
    Click.on(this.button("Application")),
    Wait.until(this.table(), isVisible()),
  );

  chooseEntity = (entity: string) => Task.where(
    `#actor views ${entity} records`,
    Click.on(this.navigation().elements(By.role("button", { name: new RegExp(`^${entity}(?: |$)`) }))
      .first()),
    Wait.until(this.root().element(By.role("heading", {
      level: 3,
      name: entity,
      exact: true,
    })), isVisible()),
    Wait.until(this.table(), isVisible()),
  );

  deleteActionFor = (record: string, entity: string) =>
    this.table().element(By.cssContainingText("tbody tr", record))
      .element(By.role("button", { name: `Delete ${entity}`, exact: true }));
}

export const playground = new Playground();
