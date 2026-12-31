---
name: define-goal
description: Turn an explicitly stated goal and the surrounding discussion into a self-contained implementation prompt with agreed expectations and verifiable success criteria.
disable-model-invocation: true
---

# Define Goal.

Generate a self-contained prompt for a future implementation session.

Use only the current conversation and the user's input.
Do not investigate the codebase, modify files, or implement the goal.

## Extract the goal

- Use the user's explicit goal as the source of truth.
- If the user has not stated a goal, ask them to state it.
- Incorporate relevant decisions and constraints agreed upon
  during the discussion.
- Prefer later corrections over earlier decisions.
- Exclude rejected alternatives and unconfirmed suggestions.
- Ask for clarification when unresolved ambiguity would materially
  change the goal or expectations.

## Define expectations and verification

- Describe expected behavior, scope, and constraints.
- Mention specific files and abstractions when their involvement
  has been established in the discussion.
- Preserve relevant examples and domain terminology.
- Derive observable verification criteria from the goal and
  expectations, including relevant negative cases and regressions.
- Do not introduce additional requirements or implementation decisions.

## Output

Return only the generated prompt in the following structure.

### Structure

```md
# Goal

<One sentence describing the desired outcome>.

## My expectations

<list of changes in the code, abstractions, decisions, constraints and behavior the user has agreed to and expects to be done>

## Verification

<Observable criteria demonstrating that the goal is satisfied>

## Guidance

Prefer the simplest implementation that satisfies the agreed
requirements and fits the existing design.

Pause implementation and seek clarification when:

- Requirements are ambiguous or conflicting.
- A new implicit requirement emerges.
- Existing tests or ADRs contradict the expected behavior.
- Accidental complexity emerges.
- Unexpected implementation details affect the design.
- A new abstraction appears necessary.
- Hacky workaround is required.
- Major refactoring is required to accomplish the goal.

Explain the problem, shortly present viable alternatives and their
trade-offs.
```
