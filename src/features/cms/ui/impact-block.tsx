import { impactRows, type ImpactRow } from "../impact";
import type { BlockProps } from "./block-renderers";

type Labels = { year: string; figure: string; text: string };

function Timeline({ rows, labels }: { rows: ImpactRow[]; labels: Labels }) {
  return (
    <ol className="cms-impact-timeline-list">
      {rows.map((row, index) => (
        <li key={index}>
          {row.year && <h3 className="cms-impact-year">{row.year}</h3>}
          <div className="cms-impact-body">
            {row.figure && (
              <p className="cms-impact-figure">
                {labels.figure && <span>{labels.figure}</span>}
                <strong>{row.figure}</strong>
              </p>
            )}
            {row.text && <p className="cms-impact-text">{row.text}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Table({
  rows,
  labels,
  headingId,
}: {
  rows: ImpactRow[];
  labels: Labels;
  headingId?: string;
}) {
  return (
    <table
      className="cms-impact-table"
      aria-labelledby={headingId}
      aria-label={headingId ? undefined : "Impact by year"}
    >
      <thead>
        <tr>
          <th scope="col">{labels.year}</th>
          <th scope="col">{labels.figure}</th>
          <th scope="col">{labels.text}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index}>
            <th scope="row">{row.year}</th>
            <td className="cms-impact-figure-cell" data-label={labels.figure}>
              {row.figure}
            </td>
            <td>{row.text}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Results year by year as a timeline or a table. Phones stack both looks;
 * colours, corners and type come from the website's theme tokens.
 */
export function ImpactByYearBlock({
  editing = false,
  ...props
}: BlockProps<"ImpactByYear"> & { editing?: boolean }) {
  const rows = impactRows(props.items);
  if (!rows.length && !editing) return null;
  const headingId = props.title
    ? `impact-${props.id.replace(/[^\w-]/gu, "")}`
    : undefined;
  // Column names stay readable when the club clears one.
  const labels: Labels = {
    year: props.yearLabel.trim() || "Year",
    figure: props.figureLabel.trim(),
    text: props.textLabel.trim(),
  };
  return (
    <section className={`cms-block cms-impact cms-impact-look-${props.layout}`}>
      {(props.title || props.introduction) && (
        <header className="cms-section-heading">
          {props.title && <h2 id={headingId}>{props.title}</h2>}
          {props.introduction && <p>{props.introduction}</p>}
        </header>
      )}
      {!rows.length ? (
        <p className="field-help">
          Add a year in this block&apos;s settings. Visitors see the block once
          it has a year.
        </p>
      ) : props.layout === "table" ? (
        <Table
          rows={rows}
          headingId={headingId}
          labels={{
            ...labels,
            figure: labels.figure || "Result",
            text: labels.text || "Details",
          }}
        />
      ) : (
        <Timeline rows={rows} labels={labels} />
      )}
    </section>
  );
}
