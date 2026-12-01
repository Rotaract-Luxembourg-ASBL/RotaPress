import type { SVGProps } from "react";
import type { FormField } from "../form_schemas";

/* One small line drawing per kind of question, and a few builder actions. */
const paths = {
  text: "M3 8h18v8H3zM7 12h5",
  textarea: "M3 5h18v14H3zM7 9h10M7 12h10M7 15h6",
  email: "M3 5h18v14H3zM3 5l9 7 9-7",
  phone:
    "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2",
  url: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  choice: "M3 6h18v12H3zM14 11l2 2 2-2M7 12h4",
  radio:
    "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5",
  multiselect: "m3 7 2 2 3-4M3 16l2 2 3-4M12 7h9M12 17h9",
  checkbox: "M4 4h16v16H4zM8 12l3 3 5-6",
  consent: "M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6zM9 12l2 2 4-4",
  rating:
    "m12 3 2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9l-5.4 2.9 1.1-6.1L3.2 9.4l6.1-.8z",
  number: "M9 4 7 20M17 4l-2 16M4 9h17M3 15h17",
  date: "M3 5h18v16H3zM3 10h18M7 3v4M17 3v4M7 14h3M14 14h3",
  time: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v5l3 2",
  heading: "M5 6h14M12 6v12M9 18h6",
  page_break: "M5 3h14v6H5zM5 15h14v6H5zM2 12h3M8 12h3M13 12h3M19 12h3",
  preview:
    "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6",
  condition: "M5 4v7a4 4 0 0 0 4 4h10M15 11l4 4-4 4",
} as const;

export type BuilderIconName = keyof typeof paths;

export function BuilderIcon({
  name,
  ...props
}: SVGProps<SVGSVGElement> & { name: BuilderIconName }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function FieldIcon({ type }: { type: FormField["type"] }) {
  return <BuilderIcon name={type} />;
}
