package sync

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"slices"

	"google.golang.org/api/sheets/v4"
)

// errSheetNotFound is returned when a sheet tab doesn't exist in the spreadsheet
var errSheetNotFound = errors.New("sheet tab not found")

// SheetInfo contains metadata about a sheet tab
type SheetInfo struct {
	Title   string
	SheetID int64
	Index   int
}

// TabColor represents an RGB color for Google Sheets tab coloring
type TabColor struct {
	R float64 `json:"r"`
	G float64 `json:"g"`
	B float64 `json:"b"`
}

// TabPropertyUpdate holds updates for a single tab in a batch operation
type TabPropertyUpdate struct {
	TabName string
	SheetID int64
	Color   *TabColor // nil if no color change
	Index   *int      // nil if no index change
}

// SheetsWriter interface for writing to Google Sheets (enables mocking)
type SheetsWriter interface {
	WriteToSheet(ctx context.Context, spreadsheetID, sheetTab string, data [][]any) error
	ClearSheet(ctx context.Context, spreadsheetID, sheetTab string) error
	// ClearLeftover empties what an earlier, larger write left outside a tab's first rows x cols
	// cells. Called after WriteToSheet, so a write that fails leaves the old rows in place.
	ClearLeftover(ctx context.Context, spreadsheetID, sheetTab string, rows, cols int) error
	EnsureSheet(ctx context.Context, spreadsheetID, sheetTab string) error
	SetTabColor(ctx context.Context, spreadsheetID, sheetTab string, color TabColor) error
	SetTabIndex(ctx context.Context, spreadsheetID, sheetTab string, index int) error
	GetSheetMetadata(ctx context.Context, spreadsheetID string) ([]SheetInfo, error)
	// BatchUpdateTabProperties updates multiple tabs' colors and indices in a single API call.
	// This significantly reduces API calls compared to individual SetTabColor/SetTabIndex calls.
	BatchUpdateTabProperties(ctx context.Context, spreadsheetID string, updates []TabPropertyUpdate) error
	// DeleteSheet deletes a sheet tab from the spreadsheet (idempotent - no error if sheet doesn't exist).
	// This is useful for removing the default "Sheet1" created by Google when a new spreadsheet is made.
	DeleteSheet(ctx context.Context, spreadsheetID, sheetTab string) error
	// DeleteColumn deletes the column under that exact header from a tab (idempotent - no error if
	// the tab or the column doesn't exist).
	DeleteColumn(ctx context.Context, spreadsheetID, sheetTab, header string) error
	// ApplyFormatting applies one tab's whole appearance -- merges, frozen rows,
	// column widths, cell styles and borders -- in a single batchUpdate.
	// One call per tab, not per block: a 63-household roster is one round trip.
	ApplyFormatting(ctx context.Context, spreadsheetID string, format *SheetFormat) error
}

// RealSheetsWriter implements SheetsWriter using the Google Sheets API
type RealSheetsWriter struct {
	service *sheets.Service
}

// NewRealSheetsWriter creates a new RealSheetsWriter
func NewRealSheetsWriter(service *sheets.Service) *RealSheetsWriter {
	return &RealSheetsWriter{service: service}
}

// sheetFormula marks a cell an exporter deliberately writes as a formula (the
// index tab's "Open" links). Every other string is written as the text it is.
type sheetFormula string

// plainDecimal matches a plain decimal number such as -12, +3.5 or 1e5. It is
// deliberately narrower than strconv.ParseFloat, which also accepts forms
// Sheets does not read as numbers (-Inf, -nan, hex floats).
var plainDecimal = regexp.MustCompile(`^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$`)

// plainSheetValue keeps a text cell from being read as a formula. Sheets reads
// every value as if a person typed it, so a string starting with = + - or @
// would turn into a formula. A leading apostrophe makes Sheets keep the rest
// as text and hide the apostrophe. Plain numbers ("-12", "+3.5") are left
// alone so amounts staff sum stay numbers; non-strings pass through. It does
// not stop Sheets reading other text (a leading-zero code, 1/2) as a number or
// date; that is unchanged.
func plainSheetValue(v any) any {
	s, ok := v.(string)
	if !ok || s == "" {
		return v
	}
	switch s[0] {
	case '=', '+', '-', '@', '\t', '\r':
		if plainDecimal.MatchString(s) {
			return v
		}
		return "'" + s
	}
	return v
}

// WriteToSheet writes data to a specific sheet tab
func (w *RealSheetsWriter) WriteToSheet(
	ctx context.Context, spreadsheetID, sheetTab string, data [][]any,
) error {
	plain := make([][]any, len(data))
	for i, row := range data {
		plain[i] = make([]any, len(row))
		for j, cell := range row {
			if f, ok := cell.(sheetFormula); ok {
				plain[i][j] = string(f)
				continue
			}
			plain[i][j] = plainSheetValue(cell)
		}
	}
	valueRange := &sheets.ValueRange{
		Values: plain,
	}

	_, err := w.service.Spreadsheets.Values.Update(
		spreadsheetID,
		sheetTab+"!A1",
		valueRange,
	).ValueInputOption("USER_ENTERED").Context(ctx).Do()
	if err != nil {
		return fmt.Errorf("updating sheet %s: %w", sheetTab, err)
	}

	return nil
}

// ClearSheet clears all data from a sheet tab
func (w *RealSheetsWriter) ClearSheet(ctx context.Context, spreadsheetID, sheetTab string) error {
	_, err := w.service.Spreadsheets.Values.Clear(
		spreadsheetID,
		sheetTab+"!A:Z",
		&sheets.ClearValuesRequest{},
	).Context(ctx).Do()
	if err != nil {
		return fmt.Errorf("clearing sheet %s: %w", sheetTab, err)
	}

	return nil
}

// clearedColumns is how far right a tab is cleared (A:Z, as ClearSheet does) unless the data
// itself is wider. What staff keep further right is left alone.
const clearedColumns = 26

// ClearLeftover empties everything outside a tab's first rows x cols cells, as far right as
// clearedColumns. Google refuses a range outside the tab's grid, so the grid is read first.
func (w *RealSheetsWriter) ClearLeftover(
	ctx context.Context, spreadsheetID, sheetTab string, rows, cols int,
) error {
	spreadsheet, err := w.service.Spreadsheets.Get(spreadsheetID).Context(ctx).Do()
	if err != nil {
		return fmt.Errorf("getting spreadsheet: %w", err)
	}
	i := slices.IndexFunc(spreadsheet.Sheets, func(s *sheets.Sheet) bool { return s.Properties.Title == sheetTab })
	if i < 0 {
		return fmt.Errorf("sheet tab %q: %w", sheetTab, errSheetNotFound)
	}
	grid := spreadsheet.Sheets[i].Properties.GridProperties
	if grid == nil {
		return nil
	}
	gridRows, lastCol := int(grid.RowCount), min(int(grid.ColumnCount), max(clearedColumns, cols))

	var ranges []string
	if gridRows > rows {
		ranges = append(ranges, fmt.Sprintf("%s!A%d:%s%d", sheetTab, rows+1, columnLetters(lastCol), gridRows))
	}
	if lastCol > cols {
		ranges = append(ranges, fmt.Sprintf("%s!%s1:%s%d", sheetTab, columnLetters(cols+1), columnLetters(lastCol), rows))
	}
	if len(ranges) == 0 {
		return nil
	}
	if _, err := w.service.Spreadsheets.Values.BatchClear(
		spreadsheetID, &sheets.BatchClearValuesRequest{Ranges: ranges},
	).Context(ctx).Do(); err != nil {
		return fmt.Errorf("clearing old rows of sheet %s: %w", sheetTab, err)
	}
	return nil
}

// columnLetters is the A1 name of a 1-based column: 1 is A, 27 is AA.
func columnLetters(col int) string {
	name := ""
	for ; col > 0; col = (col - 1) / 26 {
		name = string(rune('A'+(col-1)%26)) + name
	}
	return name
}

// EnsureSheet creates a sheet tab if it doesn't exist (idempotent)
func (w *RealSheetsWriter) EnsureSheet(ctx context.Context, spreadsheetID, sheetTab string) error {
	// Get spreadsheet metadata to check existing tabs
	spreadsheet, err := w.service.Spreadsheets.Get(spreadsheetID).Context(ctx).Do()
	if err != nil {
		return fmt.Errorf("getting spreadsheet: %w", err)
	}

	// Check if tab already exists
	for _, sheet := range spreadsheet.Sheets {
		if sheet.Properties.Title == sheetTab {
			// Tab already exists, nothing to do
			return nil
		}
	}

	// Tab doesn't exist, create it
	addSheetRequest := &sheets.Request{
		AddSheet: &sheets.AddSheetRequest{
			Properties: &sheets.SheetProperties{
				Title: sheetTab,
			},
		},
	}

	batchUpdateRequest := &sheets.BatchUpdateSpreadsheetRequest{
		Requests: []*sheets.Request{addSheetRequest},
	}

	_, err = w.service.Spreadsheets.BatchUpdate(spreadsheetID, batchUpdateRequest).Context(ctx).Do()
	if err != nil {
		return fmt.Errorf("creating sheet tab %s: %w", sheetTab, err)
	}

	slog.Info("Created new sheet tab", "tab", sheetTab)
	return nil
}

// SetTabColor sets the color for a sheet tab
func (w *RealSheetsWriter) SetTabColor(ctx context.Context, spreadsheetID, sheetTab string, color TabColor) error {
	// Get sheet ID by looking up tab name
	sheetID, err := w.getSheetID(ctx, spreadsheetID, sheetTab)
	if err != nil {
		return fmt.Errorf("getting sheet ID: %w", err)
	}

	// Update tab color
	req := &sheets.BatchUpdateSpreadsheetRequest{
		Requests: []*sheets.Request{{
			UpdateSheetProperties: &sheets.UpdateSheetPropertiesRequest{
				Properties: &sheets.SheetProperties{
					SheetId: sheetID,
					TabColorStyle: &sheets.ColorStyle{
						RgbColor: &sheets.Color{
							Red:   color.R,
							Green: color.G,
							Blue:  color.B,
						},
					},
				},
				Fields: "tabColorStyle",
			},
		}},
	}

	_, err = w.service.Spreadsheets.BatchUpdate(spreadsheetID, req).Context(ctx).Do()
	if err != nil {
		return fmt.Errorf("setting tab color for %s: %w", sheetTab, err)
	}

	return nil
}

// SetTabIndex sets the position (index) of a sheet tab
func (w *RealSheetsWriter) SetTabIndex(ctx context.Context, spreadsheetID, sheetTab string, index int) error {
	// Get sheet ID by looking up tab name
	sheetID, err := w.getSheetID(ctx, spreadsheetID, sheetTab)
	if err != nil {
		return fmt.Errorf("getting sheet ID: %w", err)
	}

	// Update sheet index
	req := &sheets.BatchUpdateSpreadsheetRequest{
		Requests: []*sheets.Request{{
			UpdateSheetProperties: &sheets.UpdateSheetPropertiesRequest{
				Properties: &sheets.SheetProperties{
					SheetId: sheetID,
					Index:   int64(index),
				},
				Fields: "index",
			},
		}},
	}

	_, err = w.service.Spreadsheets.BatchUpdate(spreadsheetID, req).Context(ctx).Do()
	if err != nil {
		return fmt.Errorf("setting tab index for %s: %w", sheetTab, err)
	}

	return nil
}

// GetSheetMetadata returns metadata for all sheets in the spreadsheet
func (w *RealSheetsWriter) GetSheetMetadata(ctx context.Context, spreadsheetID string) ([]SheetInfo, error) {
	spreadsheet, err := w.service.Spreadsheets.Get(spreadsheetID).Context(ctx).Do()
	if err != nil {
		return nil, fmt.Errorf("getting spreadsheet: %w", err)
	}

	result := make([]SheetInfo, 0, len(spreadsheet.Sheets))
	for _, sheet := range spreadsheet.Sheets {
		result = append(result, SheetInfo{
			Title:   sheet.Properties.Title,
			SheetID: sheet.Properties.SheetId,
			Index:   int(sheet.Properties.Index),
		})
	}

	return result, nil
}

// BatchUpdateTabProperties updates multiple tabs' colors and indices in a single API call.
// This reduces API calls from O(n*2) to O(1) for n tabs, avoiding rate limits.
func (w *RealSheetsWriter) BatchUpdateTabProperties(
	ctx context.Context,
	spreadsheetID string,
	updates []TabPropertyUpdate,
) error {
	if len(updates) == 0 {
		return nil
	}

	// Build batch request with all property updates
	requests := make([]*sheets.Request, 0, len(updates)*2) // up to 2 requests per tab (color + index)

	for _, update := range updates {
		// Add color update if specified
		if update.Color != nil {
			requests = append(requests, &sheets.Request{
				UpdateSheetProperties: &sheets.UpdateSheetPropertiesRequest{
					Properties: &sheets.SheetProperties{
						SheetId: update.SheetID,
						TabColorStyle: &sheets.ColorStyle{
							RgbColor: &sheets.Color{
								Red:   update.Color.R,
								Green: update.Color.G,
								Blue:  update.Color.B,
							},
						},
					},
					Fields: "tabColorStyle",
				},
			})
		}

		// Add index update if specified
		if update.Index != nil {
			requests = append(requests, &sheets.Request{
				UpdateSheetProperties: &sheets.UpdateSheetPropertiesRequest{
					Properties: &sheets.SheetProperties{
						SheetId: update.SheetID,
						Index:   int64(*update.Index),
					},
					Fields: "index",
				},
			})
		}
	}

	if len(requests) == 0 {
		return nil
	}

	// Execute single batch request for all updates
	batchReq := &sheets.BatchUpdateSpreadsheetRequest{
		Requests: requests,
	}

	_, err := w.service.Spreadsheets.BatchUpdate(spreadsheetID, batchReq).Context(ctx).Do()
	if err != nil {
		return fmt.Errorf("batch updating tab properties: %w", err)
	}

	slog.Info("Batch updated tab properties",
		"tabs", len(updates),
		"requests", len(requests),
	)

	return nil
}

// getSheetID looks up the sheet ID for a given tab name
func (w *RealSheetsWriter) getSheetID(ctx context.Context, spreadsheetID, sheetTab string) (int64, error) {
	spreadsheet, err := w.service.Spreadsheets.Get(spreadsheetID).Context(ctx).Do()
	if err != nil {
		return 0, fmt.Errorf("getting spreadsheet: %w", err)
	}

	for _, sheet := range spreadsheet.Sheets {
		if sheet.Properties.Title == sheetTab {
			return sheet.Properties.SheetId, nil
		}
	}

	return 0, fmt.Errorf("sheet tab %q: %w", sheetTab, errSheetNotFound)
}

// DeleteSheet deletes a sheet tab from the spreadsheet (idempotent).
// Returns nil if the sheet doesn't exist (no error - idempotent behavior).
func (w *RealSheetsWriter) DeleteSheet(ctx context.Context, spreadsheetID, sheetTab string) error {
	sheetID, err := w.getSheetID(ctx, spreadsheetID, sheetTab)
	if err != nil {
		if errors.Is(err, errSheetNotFound) {
			// Sheet not found - idempotent success
			return nil
		}
		return fmt.Errorf("looking up sheet %s: %w", sheetTab, err)
	}

	req := &sheets.BatchUpdateSpreadsheetRequest{
		Requests: []*sheets.Request{{
			DeleteSheet: &sheets.DeleteSheetRequest{
				SheetId: sheetID,
			},
		}},
	}

	_, err = w.service.Spreadsheets.BatchUpdate(spreadsheetID, req).Context(ctx).Do()
	if err != nil {
		return fmt.Errorf("deleting sheet %s: %w", sheetTab, err)
	}

	slog.Info("Deleted sheet tab", "tab", sheetTab)
	return nil
}

// DeleteColumn deletes the column whose first cell is exactly header, looking as far right as
// clearedColumns (idempotent). Past Z the columns stay where they are: a tab that has any gets an
// empty column at Z, or the next ClearLeftover would empty whatever staff keep at AA.
func (w *RealSheetsWriter) DeleteColumn(ctx context.Context, spreadsheetID, sheetTab, header string) error {
	spreadsheet, err := w.service.Spreadsheets.Get(spreadsheetID).Context(ctx).Do()
	if err != nil {
		return fmt.Errorf("getting spreadsheet: %w", err)
	}
	i := slices.IndexFunc(spreadsheet.Sheets, func(s *sheets.Sheet) bool { return s.Properties.Title == sheetTab })
	if i < 0 || spreadsheet.Sheets[i].Properties.GridProperties == nil {
		return nil
	}
	sheetID := spreadsheet.Sheets[i].Properties.SheetId
	gridCols := int(spreadsheet.Sheets[i].Properties.GridProperties.ColumnCount)

	headerRow := fmt.Sprintf("%s!A1:%s1", sheetTab, columnLetters(min(gridCols, clearedColumns)))
	cells, err := w.service.Spreadsheets.Values.Get(spreadsheetID, headerRow).Context(ctx).Do()
	if err != nil {
		return fmt.Errorf("reading the headers of sheet %s: %w", sheetTab, err)
	}
	if len(cells.Values) == 0 {
		return nil
	}
	col := slices.Index(cells.Values[0], any(header))
	if col < 0 {
		return nil
	}

	columnAt := func(start int) *sheets.DimensionRange {
		return &sheets.DimensionRange{
			SheetId: sheetID, Dimension: "COLUMNS", StartIndex: int64(start), EndIndex: int64(start + 1),
		}
	}
	requests := []*sheets.Request{{DeleteDimension: &sheets.DeleteDimensionRequest{Range: columnAt(col)}}}
	if gridCols > clearedColumns {
		requests = append(requests, &sheets.Request{
			InsertDimension: &sheets.InsertDimensionRequest{Range: columnAt(clearedColumns - 1)},
		})
	}
	_, err = w.service.Spreadsheets.BatchUpdate(
		spreadsheetID, &sheets.BatchUpdateSpreadsheetRequest{Requests: requests},
	).Context(ctx).Do()
	if err != nil {
		return fmt.Errorf("deleting column %s of sheet %s: %w", header, sheetTab, err)
	}

	slog.Info("Deleted sheet column", "tab", sheetTab, "column", header, "spreadsheet", spreadsheetID)
	return nil
}

// ApplyFormatting applies a tab's formatting directives in a single batchUpdate.
// A format carrying no directives issues no API call at all.
func (w *RealSheetsWriter) ApplyFormatting(
	ctx context.Context, spreadsheetID string, format *SheetFormat,
) error {
	if format == nil || format.isEmpty() {
		return nil
	}

	requests, err := buildFormatRequests(format)
	if err != nil {
		return fmt.Errorf("building formatting requests: %w", err)
	}
	if len(requests) == 0 {
		return nil
	}

	req := &sheets.BatchUpdateSpreadsheetRequest{Requests: requests}
	if _, err := w.service.Spreadsheets.BatchUpdate(spreadsheetID, req).Context(ctx).Do(); err != nil {
		return fmt.Errorf("applying formatting to sheet %d: %w", format.SheetID, err)
	}

	slog.Debug("Applied sheet formatting", "sheet_id", format.SheetID, "requests", len(requests))
	return nil
}

// SessionRecord represents a session for export (used by loadSessions for lookups)
type SessionRecord struct {
	Name      string
	Type      string
	StartDate string
	EndDate   string
	Year      int
}

// PersonInfo holds person data for lookup
type PersonInfo struct {
	FirstName string
	LastName  string
	Gender    string
	Grade     int
}

// safeString safely converts any to string
func safeString(v any) string {
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	return fmt.Sprintf("%v", v)
}
