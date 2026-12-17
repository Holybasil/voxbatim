export const POST = async (request: Request) => {
  if (process.env.NODE_ENV !== "development") return new Response(null, { status: 404 })
  console.info("shadow timing", await request.text())
  return new Response(null, { status: 204 })
}
