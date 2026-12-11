import { compileEditedAbility } from "../auth/edited-ability";
import { EvaluationError } from "../auth/evaluation";
import { copyRuleData } from "../auth/validated-rules";

self.onmessage = (event: MessageEvent) => {
  const { source, scenario, user } = event.data;
  const port = event.ports[0];
  try {
    const rules = compileEditedAbility(source, scenario)(user).rules;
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
