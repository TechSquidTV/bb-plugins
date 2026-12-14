/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See VSCode-LICENSE.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
// Adapted from microsoft/vscode 95eb928f220c6d1a7cec3ebb0d1a942f67ec1597
// src/vs/base/common/comparers.ts and src/vs/workbench/contrib/files/browser/fileActions.ts
import { extname, basename } from "node:path";
const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});
export function compareFileNames(a: string, b: string) {
  const result = collator.compare(a, b);
  if (result === 0 && a !== b) return a < b ? -1 : 1;
  return result;
}

// Explorer's default "simple" incremental naming
export function incrementFileName(name: string, isFolder: boolean) {
  const extSuffix = isFolder ? "" : extname(name);
  const namePrefix = basename(name, extSuffix);
  const match = /^(.+ copy)( \d+)?$/.exec(namePrefix);
  if (!match) return namePrefix + " copy" + extSuffix;
  const number = match[2] ? parseInt(match[2]) : 1;
  return match[1] + (number === 0 ? "" : number < 1 << 30 ? " " + (number + 1) : match[2] + " copy") + extSuffix;
}
