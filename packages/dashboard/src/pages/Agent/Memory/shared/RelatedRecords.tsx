import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { libraryStyles as ui } from "../memoryStyles";

export default function RelatedRecords({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState(false);

  return (
    <details
      className={ui.relatedRecords}
      onToggle={(event) => {
        if (event.target === event.currentTarget && event.currentTarget.open)
          setOpened(true);
      }}
    >
      <summary>
        <ChevronRight size={15} aria-hidden />
        {label}
      </summary>
      {opened && children}
    </details>
  );
}
