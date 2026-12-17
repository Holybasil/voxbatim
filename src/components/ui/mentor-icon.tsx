import { cn } from "@/lib/utils"

const MentorIcon = ({ className }: { className?: string }) => (
  <svg viewBox="247 140 760 760" aria-hidden="true" className={cn("size-5 shrink-0", className)}>
    <path
      fill="currentColor"
      fillRule="evenodd"
      d="M393 873 C334 817 302 731 303 640 C303 464 446 320 623 320
        C802 320 942 465 942 648 C942 710 928 768 898 816
        C866 871 807 846 692 786 C635 757 604 744 558 744
        C487 744 428 792 412 867 Q409 884 393 873 Z
        M490 587 C490 480 768 563 768 654 C768 776 490 672 490 587 Z"
    ></path>
    <path fill="currentColor" d="M478 380 C492 300 478 228 446 168 C548 196 628 262 668 336 Z"></path>
  </svg>
)

export { MentorIcon }
