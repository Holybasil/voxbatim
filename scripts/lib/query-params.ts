import ts from "typescript"

const highestPlaceholder = (text: string) =>
  Math.max(0, ...[...text.matchAll(/\$(\d+)/g)].map(match => Number(match[1])))

interface QueryParamMismatch {
  line: number
  placeholders: number
  params: number
  exact: boolean
}

interface QueryParamFindings {
  checked: number
  skipped: number[]
  mismatches: QueryParamMismatch[]
}

const declarations = file => {
  const found = new Map()
  const visit = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const name = node.name.text
      found.set(name, found.has(name) ? null : node.initializer)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

const unwrap = node => (ts.isAsExpression(node) || ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node)

const queryText = (node, decls, seen = new Set()) => {
  node = unwrap(node)
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return { text: node.text, exact: true }
  if (ts.isIdentifier(node)) {
    const init = decls.get(node.text)
    if (!init || seen.has(node.text)) return null
    return queryText(init, decls, new Set([...seen, node.text]))
  }
  if (ts.isTemplateExpression(node)) {
    let text = node.head.text
    let exact = true
    for (const span of node.templateSpans) {
      const part = queryText(span.expression, decls, seen)
      if (part) text += part.text
      exact &&= Boolean(part?.exact)
      text += span.literal.text
    }
    return { text, exact }
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = queryText(node.left, decls, seen)
    const right = queryText(node.right, decls, seen)
    if (!left && !right) return null
    return { text: (left?.text ?? "") + (right?.text ?? ""), exact: Boolean(left?.exact && right?.exact) }
  }
  return null
}

const paramCounts = (node, decls) => {
  if (!node) return [0]
  node = unwrap(node)
  if (ts.isArrayLiteralExpression(node)) return node.elements.some(ts.isSpreadElement) ? null : [node.elements.length]
  if (ts.isIdentifier(node) && decls.get(node.text)) return paramCounts(decls.get(node.text), decls)
  if (ts.isConditionalExpression(node)) {
    const whenTrue = paramCounts(node.whenTrue, decls)
    const whenFalse = paramCounts(node.whenFalse, decls)
    return whenTrue && whenFalse ? [...whenTrue, ...whenFalse] : null
  }
  return null
}

/**
 * Every `<x>.query(text, params)` call in one source file whose placeholders can be counted. A query
 * whose text is built from parts that cannot be read here counts only its readable `$n`, which is then
 * a floor: more parameters than that may be right, fewer never are. Calls whose text or parameters
 * cannot be read at all are listed by line in `skipped`.
 */
export const queryParamFindings = (source, fileName = "file.ts") => {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)
  const decls = declarations(file)
  const findings: QueryParamFindings = { checked: 0, skipped: [], mismatches: [] }
  const lineOf = node => file.getLineAndCharacterOfPosition(node.getStart()).line + 1
  const visit = node => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "query" &&
      node.arguments.length >= 1
    ) {
      const text = queryText(node.arguments[0], decls)
      const counts = paramCounts(node.arguments[1], decls)
      if (!text || !counts) findings.skipped.push(lineOf(node))
      else {
        findings.checked++
        const highest = highestPlaceholder(text.text)
        const params = Math.min(...counts)
        if (text.exact ? counts.some(count => count !== highest) : highest > params) {
          findings.mismatches.push({ line: lineOf(node), placeholders: highest, params, exact: text.exact })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return findings
}
