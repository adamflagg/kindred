package sync

import (
	"log/slog"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// enrollmentHoldNoticeNights is how many nights in a row the jobs that go by enrollment may wait
// (enrollmentDeleteHoldReason) before staff are told. A night or two is CampMinder having a bad one,
// and it puts itself right. A record that is broken every day would hold them all season.
const enrollmentHoldNoticeNights = 3

// enrollmentHoldRunLimit bounds how far back a streak is counted.
const enrollmentHoldRunLimit = 500

// EnrollmentHold is a season's hold as Manage > Sync shows it.
type EnrollmentHold struct {
	Nights int    `json:"nights"`
	Reason string `json:"reason"` // what was wrong with the latest attendee sync: failed, errors, rejected, removed
}

// enrollmentHoldNights is the season's hold when it has lasted enrollmentHoldNoticeNights nights in a
// row, else nil. It counts back from the newest attendee sync to the last complete one, which
// released everything. Several syncs in one Pacific day are one night.
func enrollmentHoldNights(app core.App, year int) *EnrollmentHold {
	// The page polls this, and there are many syncs a day, so a season with no hold reads one run.
	if app == nil || enrollmentDeleteHold(app, year) == "" {
		return nil
	}
	runs, err := app.FindRecordsByFilter(syncRunsCollection,
		"service = {:svc} && year = {:year} && dry_run = false", "-started", enrollmentHoldRunLimit, 0,
		dbx.Params{"svc": serviceNameAttendees, "year": year})
	if err != nil {
		slog.Warn("Could not read how long the enrollment jobs have waited", "year", year, "error", err)
		return nil
	}
	hold := &EnrollmentHold{}
	days := map[string]bool{}
	for _, r := range runs {
		reason := enrollmentHoldCode(&attendeeSyncRun{
			Status: r.GetString("status"), Errors: r.GetInt("errors_count"),
			Rejected: r.GetInt("rejected_count"), Deleted: r.GetInt("deleted_count"),
		})
		if reason == "" {
			break
		}
		if hold.Reason == "" {
			hold.Reason = reason
		}
		days[r.GetDateTime("started").Time().In(campLocation()).Format("2006-01-02")] = true
	}
	hold.Nights = len(days)
	if hold.Nights < enrollmentHoldNoticeNights {
		return nil
	}
	return hold
}

// enrollmentHoldCode is enrollmentDeleteHoldReason as a word the page writes its sentence from. The
// retired-rows reason is left out: only a closed season retires rows, and its attendee sync does not
// run nightly.
func enrollmentHoldCode(run *attendeeSyncRun) string {
	switch {
	case enrollmentDeleteHoldReason(run) == "":
		return ""
	case run.Status != statusSuccess:
		return "failed"
	case run.Errors > 0:
		return "errors"
	case run.Rejected > 0:
		return "rejected"
	}
	return "removed"
}
