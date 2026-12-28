package lineage

import (
	"log/slog"
	"net/http"

	"github.com/pocketbase/pocketbase/core"

	pbsync "github.com/camp/kindred/pocketbase/sync"
)

// AuditPath is the read endpoint behind Admin > Sync's session matching line.
const AuditPath = "/api/custom/lineage/audit"

// RegisterRoutes mounts the audit read endpoint. It only reads, so it takes bunking.manage
// (sync.RequirePermission); the routes that start or stop a sync are an administrator's.
func RegisterRoutes(e *core.ServeEvent) {
	e.Router.GET(AuditPath, pbsync.RequirePermission("bunking.manage", handleAudit))
}

type auditSessionJSON struct {
	Year int    `json:"year"`
	CMID int    `json:"cm_id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
}

type auditLengthJSON struct {
	Year       int    `json:"year"`
	CMID       int    `json:"cm_id"`
	Name       string `json:"name"`
	PrevNights int    `json:"prev_nights"`
	Nights     int    `json:"nights"`
}

type auditResponse struct {
	Loaded             bool               `json:"loaded"`
	Unreviewed         []auditSessionJSON `json:"unreviewed"`
	LengthChanged      []auditLengthJSON  `json:"length_changed"`
	RowsWithoutSession int                `json:"rows_without_session"`
}

// summarizeAudit shapes findings for the wire. Session ids and names come from camp_sessions;
// nothing read from the lineage rows (keys, notes, reviewed names) is returned, and a row
// without a session is only counted.
func summarizeAudit(findings []Finding) auditResponse {
	out := auditResponse{Loaded: true, Unreviewed: []auditSessionJSON{}, LengthChanged: []auditLengthJSON{}}
	for _, f := range findings {
		switch f.Kind {
		case KindNotLoaded:
			out.Loaded = false
		case KindRowWithoutSess:
			out.RowsWithoutSession++
		case KindLengthChanged:
			out.LengthChanged = append(out.LengthChanged, auditLengthJSON{
				Year: f.Year, CMID: f.SessionCMID, Name: f.Name, PrevNights: f.PrevNights, Nights: f.Nights,
			})
		default:
			out.Unreviewed = append(out.Unreviewed, auditSessionJSON{
				Year: f.Year, CMID: f.SessionCMID, Name: f.Name, Kind: f.Kind,
			})
		}
	}
	return out
}

func handleAudit(e *core.RequestEvent) error {
	from, err := auditFromSeason()
	if err != nil {
		slog.Error("session lineage audit endpoint: no primary season", "err", err)
		return e.JSON(http.StatusInternalServerError, map[string]string{"error": "the session audit could not run"})
	}
	findings, err := Audit(e.App, from)
	if err != nil {
		slog.Error("session lineage audit endpoint failed", "err", err)
		return e.JSON(http.StatusInternalServerError, map[string]string{"error": "the session audit could not run"})
	}
	return e.JSON(http.StatusOK, summarizeAudit(findings))
}
