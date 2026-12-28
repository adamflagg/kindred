package bunkrequests

import (
	"context"
	"log/slog"
	"time"

	"github.com/pocketbase/pocketbase/core"

	"github.com/camp/kindred/pocketbase/fastapi"
)

// editName is what a staff save of a request is called when it asks FastAPI to clear its caches:
// EDIT_WRITES in api/constants/sync_job_writes.py, which clears the friend graphs. Geo's list of
// who is enrolled goes too, as on every such call, and is read again when next asked for.
const editName = "bunk_request_edit"

// clearWait is how long one save waits for FastAPI, which answers in milliseconds. Shorter than a
// finished sync's wait (fastapi.InvalidateTimeout), because staff wait on it, and on every row of a
// bulk approve.
const clearWait = time.Second

// staffSaveKey marks, on the record being saved, that staff save it. It is no field of the
// collection, so PocketBase neither stores it nor sends it.
const staffSaveKey = "@staff_save"

// clearFriendGraphs calls clear after each request staff approve, decline, change, add or delete.
// The browser saves those straight to PocketBase, and FastAPI, which draws the friend graphs from
// them, keeps a graph for 15 minutes.
//
// It waits for clear before the save is answered, because the page asks for the graph again as
// soon as it is. A failed clear is logged and the save stands: the graph is then old until its 15
// minutes are up. Kindred's own services sign in as a superuser and are left out: Process Requests
// saves thousands of rows and clears once at its end, and a merge or split clears in its own route.
// The browser is a superuser too under AUTH_MODE=bypass (local only), so there the 15 minutes apply.
func clearFriendGraphs(app core.App, clearGraphs func() error) {
	mark := func(e *core.RecordRequestEvent) error {
		if !e.HasSuperuserAuth() {
			e.Record.Set(staffSaveKey, true)
		}
		return e.Next()
	}
	app.OnRecordCreateRequest("bunk_requests").BindFunc(mark)
	app.OnRecordUpdateRequest("bunk_requests").BindFunc(mark)
	app.OnRecordDeleteRequest("bunk_requests").BindFunc(mark)

	saved := func(e *core.RecordEvent) error {
		if e.Record.GetBool(staffSaveKey) {
			if err := clearGraphs(); err != nil {
				slog.Warn("Could not ask FastAPI to clear the friend graphs after a request was saved",
					"record_id", e.Record.Id, "error", err)
			}
		}
		return e.Next()
	}
	app.OnRecordAfterCreateSuccess("bunk_requests").BindFunc(saved)
	app.OnRecordAfterUpdateSuccess("bunk_requests").BindFunc(saved)
	app.OnRecordAfterDeleteSuccess("bunk_requests").BindFunc(saved)
}

func tellFastAPI() error {
	ctx, cancel := context.WithTimeout(context.Background(), clearWait)
	defer cancel()
	return fastapi.InvalidateCaches(ctx, fastapi.BaseURL(), editName) //nolint:wrapcheck // names the call itself
}
