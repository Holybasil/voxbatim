/** Text someone typed, with nothing in it that could close or open a tag of a prompt. */
export const inert = (text: string) => text.replace(/</g, "‹").replace(/>/g, "›")
