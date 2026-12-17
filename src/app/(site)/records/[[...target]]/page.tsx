import type { Metadata } from "next"

import Records from "./_components/Records"

export const metadata: Metadata = { title: "Records" }

export const generateStaticParams = () => [{ target: [] }]

const RecordsRoute = () => <Records></Records>

export default RecordsRoute
