# Webergency Typechecker VS Code Extension (TS 7.1+)

Provides live static constraint diagnostics (`TS90001`, `TS90002`, `TS90003`) and one-click quick fixes (swap contradictory bounds, clamp out-of-range numeric literals) using TypeScript 7.1+'s `typescript/vscode` `ExtensionAPI.registerLspMiddleware` hook.

## Requirements

- VS Code `>=1.95.0`
- TypeScript 7.1+ native language server extension (`TypeScriptTeam.native-preview` or built-in `vscode.typescript-language-features` with `ExtensionAPI` support)
- `@webergency-utils/typechecker` installed in the extension package

## Settings

- `webergencyTypechecker.enabled` (default: `true`): Enable or disable diagnostics and quick fixes.
- `webergencyTypechecker.severity` (default: `"error"`): Set severity to `"error"` or `"warning"`.

## Packaging & Local Install

```bash
cd vscode-extension
npm install --no-save @webergency-utils/typechecker
npx @vscode/vsce package
code --install-extension webergency-typechecker-vscode-0.1.0.vsix
```
