export const accounts = [
  { username: "postrelay_demo", color: "#2354cf" },
  { username: "studio_daily", color: "#08735e" },
  { username: "weekend_notes", color: "#a14216" },
];
export function destinations(value: unknown) {
  const names = value === undefined ? [accounts[0].username] : value;
  if (
    !Array.isArray(names) ||
    !names.length ||
    new Set(names).size !== names.length ||
    !names.every((name) => accounts.some((a) => a.username === name))
  )
    return null;
  return {
    account: names[0] as string,
    copies: JSON.stringify(names.slice(1)),
    count: names.length,
  };
}
