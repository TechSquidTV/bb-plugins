import { fileIcon } from "./lookup";
// VS Code's Seti theme. See README.md and seti/ThirdPartyNotices.txt.
import theme from "../../../seti/theme.json" with { type: "json" };
import { nameOf } from "../../shared/paths";

// BB does not supply VS Code language IDs for unopened files.
const aliases = new Map(
  Object.entries({
    bat: "cmd",
    clojure: "clj cljs cljc",
    coffeescript: "coffee",
    cpp: "cc cxx c++",
    csharp: "cs",
    "cuda-cpp": "cu",
    dockerfile: "containerfile",
    dotenv: "env",
    ignore: "gitignore",
    fsharp: "fs fsx fsi",
    handlebars: "hbs",
    html: "htm",
    javascript: "js cjs mjs",
    javascriptreact: "jsx",
    julia: "jl",
    markdown: "md mdx",
    "objective-c": "m",
    "objective-cpp": "mm",
    perl: "pl pm",
    powershell: "ps1 psm1 psd1",
    python: "py pyw pyi",
    ruby: "rb gemfile rakefile",
    rust: "rs",
    shellscript: "sh bash zsh fish bashrc zshrc",
    typescript: "ts cts mts",
    typescriptreact: "tsx",
    yaml: "yml",
    jade: "pug",
    xml: "xsl xslt",
    razor: "cshtml",
  } satisfies Partial<Record<keyof typeof theme.languageIds, string>>).flatMap(([language, extensions]) =>
    extensions.split(" ").map((ext) => [ext, language] as const),
  ),
);
const names = new Map(Object.entries(theme.fileNames));
const extensions = new Map(Object.entries(theme.fileExtensions));
const languages = new Map(Object.entries(theme.languageIds));
const definitions = new Map(
  Object.entries(theme.iconDefinitions).map(([id, def]) => [
    id,
    {
      id,
      character: String.fromCodePoint(parseInt(def.fontCharacter.slice(1), 16)),
      color: "fontColor" in def ? def.fontColor : "inherit",
    },
  ]),
);
export function fileGlyph(path: string) {
  const name = nameOf(path).toLowerCase();
  let { id, suffix } = fileIcon(name, names, extensions);
  if (!id) {
    const language = /^(docker-)?compose([.][^.]+)*[.]ya?ml$/.test(name)
      ? "dockercompose"
      : name.startsWith("dockerfile.")
        ? "dockerfile"
        : name.startsWith(".env.")
          ? "dotenv"
          : (aliases.get(suffix) ?? suffix);
    id = languages.get(language);
  }
  return definitions.get(id ?? theme.file)!;
}
