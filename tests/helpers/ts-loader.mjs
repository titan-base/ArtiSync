import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import ts from "typescript";

const src = new URL("../../src/", import.meta.url);

export function registerTypeScriptHooks() {
  return registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith("@/")) specifier = new URL(specifier.slice(2), src).href;
      if (specifier === "next/link") return nextResolve("next/link.js", context);
      if (context.parentURL?.startsWith(src.href) && /^(?:\.|file:)/.test(specifier)) {
        const url = new URL(specifier, context.parentURL).href;
        for (const suffix of ["", ".ts", ".tsx"]) {
          try { return nextResolve(url + suffix, context); } catch (error) {
            if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
          }
        }
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (!url.startsWith(src.href) || !/\.tsx?$/.test(url)) return nextLoad(url, context);
      const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
        fileName: url,
      });
      return { format: "module", source: outputText, shortCircuit: true };
    },
  });
}
