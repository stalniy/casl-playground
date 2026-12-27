Majority of tests in this folder are example based tests! They are easy to read, understand and serve the purpose of documentation.

This means:
- No conditional expectations. Every expectation is static based on the configured environment in that test.
- No conditional setup. Conditions in setup should be split between individual tests.
- Use `setup` function pattern instead of `beforeEach`. Use `Disposable` on `setup` return value to run cleanup logic after each test. Put `setup` function at the end of the file, tests are more important than implementation details.
- Specify test description using Present Simple. No `should` prefix!
- Specify `describe` description using noun for root describe. Whenever possible refer use symbol reference (e.g., `<function>.name`, `<class>.name`), this improves discoverability and IDE refactoring. Use `when ...` to describe nested boundaries that explain behavior under certain conditions.

Use property based testing only to cover some property of the abstraction when explicitly asked by user. In other cases prefer example based tests.
