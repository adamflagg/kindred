package campminder

import (
	"context"
	"fmt"
	"log/slog"
	"maps"
	"net/url"
	"slices"
	"strconv"
)

// maxAddressLength is the longest request address the calls that send a list of ids build. CampMinder
// answers HTTP 500 to an address that is too long and does not publish its limit; this stays well
// under the longest one it is known to answer.
const maxAddressLength = 5000

// pagingLength is the room listRequests keeps for the two paging parameters, which its callers add.
const pagingLength = len("&" + paramPageNumber + "=99999&" + paramPageSize + "=1000")

// idList is a query parameter that CampMinder takes once per id (id=1&id=2).
//
// Every call that puts a list in its address goes through listRequests with one of these. The other
// calls cannot send a list: makeRequest takes one value per parameter.
type idList struct {
	param string
	ids   []int
}

// newIDList is param's list: each id once, lowest first, without the ones that are not a
// CampMinder id.
func newIDList(param string, ids []int) idList {
	valid := slices.DeleteFunc(slices.Clone(ids), func(id int) bool { return id <= 0 })
	slices.Sort(valid)
	return idList{param: param, ids: slices.Compact(valid)}
}

// idLength is the room one id takes in an address, counted for the longest id.
func (l idList) idLength() int {
	if len(l.ids) == 0 {
		return 0
	}
	return len("&"+l.param+"=") + len(strconv.Itoa(l.ids[len(l.ids)-1]))
}

func (l idList) length() int { return len(l.ids) * l.idLength() }

// split cuts the list into parts of about the same size that each fit in room.
func (l idList) split(room int) [][]int {
	if len(l.ids) == 0 {
		return nil
	}
	most := max(1, room/l.idLength())
	parts := (len(l.ids) + most - 1) / most
	return slices.Collect(slices.Chunk(l.ids, (len(l.ids)+parts-1)/parts))
}

// listRequests returns the parameters of the requests that ask path for the lists' ids: one when they
// fit in one address, otherwise as many as it takes. With two lists each pair of ids is asked for by
// exactly one request. A list with no ids asks for nothing, so there is no request. Each caller adds
// the paging parameters and reads its request's own pages.
func (c *Client) listRequests(path string, params url.Values, lists ...idList) []url.Values {
	room := maxAddressLength - len(c.apiBase()+"/"+path+"?"+params.Encode()) - pagingLength

	// The shortest list first: what it leaves of its share goes to the longer ones.
	lists = slices.SortedFunc(slices.Values(lists), func(a, b idList) int { return a.length() - b.length() })
	requests := []url.Values{params}
	for i, list := range lists {
		share := room / (len(lists) - i)
		room -= min(share, list.length())
		parts := list.split(share)
		next := make([]url.Values, 0, len(requests)*len(parts))
		for _, request := range requests {
			for _, part := range parts {
				withPart := maps.Clone(request)
				for _, id := range part {
					withPart.Add(list.param, strconv.Itoa(id))
				}
				next = append(next, withPart)
			}
		}
		requests = next
	}
	if len(requests) > 1 {
		slog.Info("CampMinder list too long for one request, sending parts", "path", path, "requests", len(requests))
	}
	return requests
}

// getListPage sends one of listRequests' requests for one page.
func (c *Client) getListPage(ctx context.Context, path string, request url.Values, page, pageSize int) ([]byte, error) {
	request.Set(paramPageNumber, strconv.Itoa(page))
	request.Set(paramPageSize, strconv.Itoa(pageSize))
	return c.makeRequestWithURL(ctx, "GET", fmt.Sprintf("%s/%s?%s", c.apiBase(), path, request.Encode()))
}
