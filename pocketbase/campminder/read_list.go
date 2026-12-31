package campminder

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"strconv"
)

// listPage is one page of a CampMinder list. The rows are under Results, and under result in the lists of
// custom fields and of financial categories (encoding/json matches a name in any case).
type listPage struct {
	TotalCount int              `json:"TotalCount"`
	Results    []map[string]any `json:"Results"`
	Result     []map[string]any `json:"Result"`
}

// endedTooSoon is the error for a list that ended, with an empty page of that number, before as many rows
// came as CampMinder counts, and nil for a whole one. Taken for whole, such a list would make the rows
// left out look gone, and the sync deletes or retires what is gone.
//
// More rows than the count are fine: a row added while the list is read moves the others along, and one
// of them comes twice. A count of 0 is a list without rows, or a page that gives no count.
func endedTooSoon(page, rows, count int) error {
	if rows >= count {
		return nil
	}
	return fmt.Errorf("page %d came back empty before the end of the list: %w", page, tooFewRows(rows, count))
}

func tooFewRows(rows, count int) error {
	return fmt.Errorf("%d rows read, CampMinder counts %d", rows, count)
}

// readList reads a list whole, page by page. An error means no rows at all.
//
// With counted, CampMinder's count is the number of rows in the list, and a list that ends before that
// many came is an error (endedTooSoon). That holds for every list here but the bunks; check it over all
// pages, in a season of now and an old one, before a new list says so. Any other list ends with the first
// page that is not full.
//
// The link to a next page says nothing: CampMinder also sends one with a full page that is the last.
func readList(
	ctx context.Context, name string, pageSize int, counted bool, get func(page int) ([]byte, error),
) ([]map[string]any, error) {
	var all []map[string]any
	count := 0 // as the latest page has it: the list can change while it is read
	for page := 1; ; page++ {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		body, err := get(page)
		if err != nil {
			return nil, fmt.Errorf("%s, page %d: %w", name, page, err)
		}
		var answer listPage
		if err := json.Unmarshal(body, &answer); err != nil {
			return nil, fmt.Errorf("decode %s, page %d: %w", name, page, err)
		}
		rows := answer.Results
		if rows == nil {
			rows = answer.Result
		}
		all = append(all, rows...)
		if counted && answer.TotalCount > 0 {
			count = answer.TotalCount
		}
		if len(rows) == 0 {
			if err := endedTooSoon(page, len(all), count); err != nil {
				return nil, fmt.Errorf("%s: %w", name, err)
			}
			return all, nil
		}
		if len(rows) < pageSize && len(all) >= count {
			return all, nil
		}
	}
}

// getList reads the whole list at path, whose count is its number of rows. params are the list's own,
// without the client and the page.
func (c *Client) getList(
	ctx context.Context, name, path string, params map[string]string, pageSize int,
) ([]map[string]any, error) {
	return readList(ctx, name, pageSize, true, func(page int) ([]byte, error) {
		return c.makeRequest("GET", path, c.pageParams(params, page, pageSize))
	})
}

// pageParams is params for one page of a list of this client's camp.
func (c *Client) pageParams(params map[string]string, page, pageSize int) map[string]string {
	paged := map[string]string{
		paramClientID:   c.clientID,
		paramPageNumber: strconv.Itoa(page),
		paramPageSize:   strconv.Itoa(pageSize),
	}
	maps.Copy(paged, params)
	return paged
}
