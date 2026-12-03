interface Props {
  children: React.ReactNode;
  /** Optional right-aligned content, e.g. a count or a control. */
  trailing?: React.ReactNode;
  className?: string;
}

// Shared section header: the quiet sentence-case .label, so every section
// reads from the same typographic system and the accent stays free for the
// things that matter (the primary action, the threshold line).
export function SectionLabel({ children, trailing, className = "" }: Props) {
  return (
    <div className={`flex items-center gap-2 mb-4 ${className}`}>
      <h2 className="label">{children}</h2>
      {trailing && <div className="ml-auto">{trailing}</div>}
    </div>
  );
}
