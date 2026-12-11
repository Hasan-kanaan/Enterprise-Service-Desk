/** How often the export worker looks for queued exports. */
export const DATA_EXPORT_POLL_INTERVAL_MS = 10 * 1000;
/** A finished export can be downloaded this long; then the file is deleted. */
export const DATA_EXPORT_TTL_MS = 24 * 60 * 60 * 1000;
/** "Download my data": once per this period per person. */
export const MY_DATA_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** A running export older than this was interrupted (a restart) and fails. */
export const DATA_EXPORT_STUCK_MS = 30 * 60 * 1000;
