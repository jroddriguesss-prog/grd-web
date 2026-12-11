// Gerado a partir de central_wire.TYPES (nomes dos campos de cada tipo publicado).
export const ESQUEMA = {
 "Record": [
  "raw",
  "tag",
  "per_grd",
  "latest",
  "sigem",
  "conflict",
  "extra"
 ],
 "Snapshot": [
  "root",
  "loaded_at",
  "sigem_note",
  "records",
  "conflicts",
  "extra_notes"
 ],
 "Pending": [
  "category",
  "discipline",
  "grd",
  "tax",
  "tag",
  "status",
  "comment",
  "detail",
  "path",
  "line",
  "identity"
 ],
 "Management": [
  "consulta",
  "pending",
  "totals",
  "status_counts",
  "folder_counts",
  "tax_counts",
  "categories",
  "last_run",
  "last_summary",
  "report_path",
  "deliveries",
  "delivery_note",
  "sigem_exact",
  "sigem_available",
  "status_by_folder",
  "sigem_last",
  "last_run_id",
  "sigem_diagnostic"
 ],
 "Delivery": [
  "record",
  "state",
  "sigem_status",
  "reason",
  "send_allowed",
  "evidence_line"
 ],
 "Evidence": [
  "text",
  "detail"
 ],
 "Complement": [
  "pre",
  "egrdt",
  "refusal",
  "sgp"
 ],
 "Entry": [
  "number",
  "state",
  "discipline",
  "origin",
  "observed_at",
  "emission_date",
  "reference"
 ],
 "Register": [
  "entries",
  "history",
  "safe",
  "note",
  "next_number",
  "max_used",
  "used",
  "gaps"
 ],
 "Finding": [
  "severity",
  "category",
  "discipline",
  "grd",
  "tax",
  "rev",
  "tag",
  "detail",
  "action",
  "paths",
  "line",
  "gap_start",
  "gap_end"
 ],
 "Audit": [
  "root",
  "base_run",
  "base_time",
  "checked_at",
  "findings",
  "coverage",
  "history",
  "warning"
 ],
 "Observation": [
  "day",
  "observed",
  "base_run",
  "base_time",
  "reliable",
  "sigem_available",
  "send_safe",
  "note",
  "sigem_note",
  "scopes"
 ],
 "Execution": [
  "day",
  "count",
  "imported",
  "updated",
  "cached",
  "errors",
  "missing",
  "removed",
  "consolidated",
  "problem_runs"
 ],
 "History": [
  "observations",
  "executions",
  "restoration_day",
  "recorded_at"
 ],
 "Change": [
  "run",
  "when",
  "action",
  "base",
  "rev",
  "grd",
  "fields",
  "before",
  "after"
 ],
 "Answer": [
  "text",
  "headers",
  "rows",
  "source",
  "request",
  "metrics",
  "bars",
  "advice",
  "unavailable",
  "insights",
  "actions"
 ],
 "Request": [
  "topic",
  "discipline",
  "state",
  "key",
  "term"
 ]
};
