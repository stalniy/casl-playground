import { EvaluationError, maxAbilitySourceLength } from "../auth/evaluation";

const emitted = new Map<string, Promise<string>>();

export function transpileAbility(source: string): Promise<string> {
  if (source.length > maxAbilitySourceLength)
    return Promise.reject(new EvaluationError("invalid_source", "The ability definition exceeds the editor limit."));
  const cached = emitted.get(source);
  if (cached) return cached;
  const result = import("../components/playground/monaco-typescript")
    .then(module => module.transpileTypeScript(source))
    .catch((error) => {
      emitted.delete(source);
      throw EvaluationError.from(error);
    });
  emitted.set(source, result);
  if (emitted.size > 8) emitted.delete(emitted.keys().next().value!);
  return result;
}
