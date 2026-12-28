package google

import (
	"errors"
	"os"
)

// A dev checkout holds a copy of the live database, so the workbook ids it has stored are the
// live workbooks'. GOOGLE_SHEETS_ENABLED alone therefore must not let it write: writing also
// needs the live container, or an explicit opt-in. Reads stay on IsEnabled.

const (
	// envLiveContainer is "true" in the live PocketBase container, as the process_requests
	// gate reads it.
	envLiveContainer  = "IS_DOCKER"
	envAllowDevExport = "GOOGLE_SHEETS_ALLOW_DEV_EXPORT"
	envAutoExport     = "GOOGLE_SHEETS_AUTO_EXPORT"
)

// ErrWritesRefused is the refusal for a Google write with Sheets on but neither the live
// container nor the dev opt-in.
var ErrWritesRefused = errors.New("only the live site writes to Google; set " +
	envAllowDevExport + "=true to write from a dev checkout on purpose")

// WritesAllowed reports whether this process may write to Google.
func WritesAllowed() bool {
	return IsEnabled() && (os.Getenv(envLiveContainer) == envValueTrue || envSwitchOn(envAllowDevExport))
}

// WritesRefused reports that Sheets is on and this process still may not write: the case
// ErrWritesRefused describes. With Sheets off it is false, since that refusal is another one.
func WritesRefused() bool {
	return IsEnabled() && !WritesAllowed()
}

// AutoExportAllowed reports whether the Sheets export may run by itself: in the nightly, on
// Sunday and inside a full run. It is off unless the switch is on, and then the export runs only
// when somebody asks for it, which needs WritesAllowed alone. Reads don't depend on it.
func AutoExportAllowed() bool {
	return WritesAllowed() && envSwitchOn(envAutoExport)
}
