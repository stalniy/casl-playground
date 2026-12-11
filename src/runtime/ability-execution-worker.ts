import { compileEditedAbility } from "../auth/edited-ability";
import { EvaluationError } from "../auth/evaluation";
import { copyRuleData } from "../auth/validated-rules";

let compiled: {
  javascript: string;
  scenario: string;
  build: ReturnType<typeof compileEditedAbility>;
} | undefined;

self.onmessage = (event: MessageEvent) => {
  const { javascript, scenario, user } = event.data;
  const port = event.ports[0];
  try {
    if (!compiled || compiled.javascript !== javascript || compiled.scenario !== scenario)
      compiled = { javascript, scenario, build: compileEditedAbility(javascript, scenario) };
    const rules = compiled.build(user).rules;
    port.postMessage({ rules: copyRuleData(rules) });
  }
  catch (error) {
    const failure = EvaluationError.from(error);
    port.postMessage({ error: failure.message, code: failure.code });
  }
  finally {
    port.close();
  }
};
