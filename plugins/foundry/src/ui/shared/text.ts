/** A count with its noun, such as "1 plugin" or "3 matches". */
export function plural(count: number, one: string, many = one + "s") {
  return `${count} ${count === 1 ? one : many}`;
}
