# Desktop E2E tests

Playwright tests for the Electron app. `README.md` says how to run them. The web suite's e2e rules in the app package apply here too, quarantine included.

## Rules

- No real providers.
- A chapter must pass on its own.
- A window the others cover stops drawing. A change that must show live in several windows needs every window visible first.
- Fail a test on any page error or `console.error` it didn't expect.
