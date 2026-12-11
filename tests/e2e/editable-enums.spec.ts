import { Ensure, equals, not } from "@serenity-js/assertions";
import { Navigate, isVisible } from "@serenity-js/web";
import { test } from "./screenplay/test";
import { useCustomEnums } from "./screenplay/api";
import { playground } from "./screenplay/playground.serenity";
import { recordForm } from "./screenplay/records.serenity";

test("role and tenant controls offer only the labels in the edited schema", async ({ actor }) => {
  await actor.attemptsTo(
    playground.open("/?scenario=abac"),
    useCustomEnums(),
    Navigate.reloadPage(),
    playground.chooseEntity("User"),
    recordForm.open("Alice", "User"),
    Ensure.that(recordForm.options("role"), equals(["reader", "editor"])),
    Ensure.that(recordForm.options("tenantId"), equals(["east", "west"])),
    recordForm.choose("role", "editor"),
    recordForm.choose("tenantId", "west"),
    recordForm.save(),
    Ensure.that(recordForm.visible(), not(isVisible())),
    recordForm.open("Alice", "User"),
    Ensure.that(recordForm.fieldValue("role"), equals("editor")),
    Ensure.that(recordForm.fieldValue("tenantId"), equals("west")),
  );
});
