const PLACEHOLDER = /(^|\s)(?:sth|sb)(?=\s|$)/gi

export const bareExpression = (text: string) => {
  const bare = text.replace(PLACEHOLDER, "$1").replace(/\s+/g, " ").trim()
  return bare === "" ? text.trim() : bare
}
