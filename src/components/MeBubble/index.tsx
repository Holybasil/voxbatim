const MeBubble = ({ text, latest = false }: { text: string; latest?: boolean }) => (
  <p
    data-latest-question={latest || undefined}
    className="max-w-[85%] self-end rounded-card bg-fg/10 px-3 py-2 text-body whitespace-pre-line text-fg"
  >
    {text}
  </p>
)

export default MeBubble
