"use client"

import clsx from "clsx"
import { Search } from "lucide-react"

import AccountButton from "@/components/AccountButton"
import { openSearch, useSiteSearch } from "@/stores/site-search"

const SearchButton = ({ bar }: { bar: "phone" | "wide" }) => {
  const open = useSiteSearch(state => state.open)

  return (
    <div
      className={clsx(
        "glass flex h-11 shrink-0 items-center gap-2 rounded-full p-1",
        open && "pointer-events-none opacity-0",
      )}
    >
      <button
        type="button"
        aria-label="Search"
        data-search-trigger=""
        onClick={event => openSearch(event.currentTarget)}
        className="grid size-9 place-items-center rounded-full text-fg outline-hidden"
      >
        <Search aria-hidden="true" className="size-5"></Search>
      </button>
      <AccountButton bar={bar}></AccountButton>
    </div>
  )
}

export default SearchButton
