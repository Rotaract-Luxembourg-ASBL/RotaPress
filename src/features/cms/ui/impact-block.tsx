import { Fragment } from "react";
import { impactRows, type ImpactRow } from "../impact";
import type { BlockProps } from "./block-renderers";

type Labels = { year: string; figure: string; text: string };
type Look = { rows: ImpactRow[]; labels: Labels };

/**
 * A row with a year alone reaches the page only while editing or previewing.
 * Its empty figure and line then show where the club's own results will go.
 */
function waiting(row: ImpactRow) {
  return !row.figure.trim() && !row.text.trim();
}

function Slot({ children }: { children: string }) {
  return <span className="cms-impact-slot">{children}</span>;
}

/** A range such as 2023/2024 wraps after its separator, not inside a number. */
function YearText({ value }: { value: string }) {
  return value.split(/(?<=\d[/–-])(?=\d)/u).map((part, index) => (
    <Fragment key={index}>
      {index > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}

function Timeline({ rows, labels, titled }: Look & { titled: boolean }) {
  // Years sit one level under the block heading, or take its place.
  const Heading = titled ? "h3" : "h2";
  return (
    <ol className="cms-impact-timeline-list">
      {rows.map((row, index) => {
        const slot = waiting(row);
        return (
          <li key={index}>
            {row.year.trim() && (
              <Heading className="cms-impact-year">
                <YearText value={row.year} />
              </Heading>
            )}
            <div className="cms-impact-body">
              {(row.figure.trim() || slot) && (
                <p className="cms-impact-figure">
                  {labels.figure && <span>{labels.figure}</span>}
                  <strong>
                    {slot ? <Slot>Headline figure</Slot> : row.figure}
                  </strong>
                </p>
              )}
              {(row.text.trim() || slot) && (
                <p className="cms-impact-text">
                  {slot ? <Slot>Short line</Slot> : row.text}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/*
 * Phones restyle the table as stacked rows, which drops native table
 * semantics in some browsers, so the roles are stated explicitly.
 */
function Table({ rows, labels, headingId }: Look & { headingId?: string }) {
  return (
    <table
      className="cms-impact-table"
      role="table"
      aria-labelledby={headingId}
      aria-label={headingId ? undefined : "Impact by year"}
    >
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">
            {labels.year}
          </th>
          <th scope="col" role="columnheader">
            {labels.figure}
          </th>
          <th scope="col" role="columnheader">
            {labels.text}
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {rows.map((row, index) => {
          const slot = waiting(row);
          return (
            <tr key={index} role="row">
              {row.year.trim() ? (
                <th
                  scope="row"
                  role="rowheader"
                  className="cms-impact-year-cell"
                >
                  <YearText value={row.year} />
                </th>
              ) : (
                <td role="cell" className="cms-impact-year-cell" />
              )}
              <td
                role="cell"
                className="cms-impact-figure-cell"
                data-label={labels.figure}
              >
                {slot ? <Slot>Headline figure</Slot> : row.figure}
              </td>
              <td role="cell" className="cms-impact-text-cell">
                {slot ? <Slot>Short line</Slot> : row.text}
              </td>
            </tr>
          );
        })}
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
  const rows = impactRows(props.items, editing);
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
        <p className="field-help">Add a year in this block&apos;s settings.</p>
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
        <Timeline rows={rows} labels={labels} titled={Boolean(props.title)} />
      )}
    </section>
  );
}
