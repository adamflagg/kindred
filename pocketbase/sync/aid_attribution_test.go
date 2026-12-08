package sync

import (
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
)

type aidTestEnr struct{ person, session, status int }

// Fictional sessions. Names only matter for rule 7's answer matching.
var aidTestSessions = map[int]struct{ name, family string }{
	11: {"Session 2", programFamilySummer},
	12: {"Session 3", programFamilySummer},
	13: {"Quest North", programFamilyQuest},
	14: {"Teen Leadership", programFamilyTeen},
	21: {"Family Weekend 1", programFamilyFamilyCamp},
	31: {"Mitzvah Year 1", programFamilyBMitzvah},
	32: {"Mitzvah Year 2", programFamilyBMitzvah},
	41: {"Adult Weekend", programFamilyAdultWeekend},
}

func newAidTestContext(members map[int][]int, enrs []aidTestEnr) *aidAttributionContext {
	c := &aidAttributionContext{
		PersonsByHousehold:  members,
		EnrollmentsByPerson: map[int][]aidEnrollment{},
		SessionFamily:       map[int]string{},
		SessionByLabel:      map[string]int{},
		FAAnswersByPerson:   map[int][]string{},
		Overrides:           map[int]aidOverride{},
		Decisions:           noAidDecisionMatch{},
	}
	for id, s := range aidTestSessions {
		c.SessionFamily[id] = s.family
		c.SessionByLabel[normalizeAidLabel(s.name)] = id
	}
	for _, e := range enrs {
		c.EnrollmentsByPerson[e.person] = append(c.EnrollmentsByPerson[e.person], aidEnrollment{
			PersonCMID: e.person, SessionCMID: e.session, Family: c.SessionFamily[e.session], StatusID: e.status,
		})
	}
	return c
}

type fakeAidDecision struct{ match aidAttribution }

func (f *fakeAidDecision) MatchDecision(aidPostingInput) (aidAttribution, bool) { return f.match, true }

func TestAidAttributionRules(t *testing.T) {
	t.Parallel()
	const enrolled, waitlisted, cancelled, withdrawn = 2, 8, 32, 256
	siblings := map[int][]int{100: {1001, 1002}}
	three := map[int][]int{100: {1001, 1002, 1003}}
	household := aidPostingInput{TransactionCMID: 9001, HouseholdCMID: 100}

	tests := []struct {
		name    string
		members map[int][]int
		enrs    []aidTestEnr
		setup   func(c *aidAttributionContext)
		in      aidPostingInput
		want    aidAttribution
	}{
		{
			name: "override wins and derives its family from the session", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}},
			setup: func(c *aidAttributionContext) {
				c.Overrides[9001] = aidOverride{PersonCMID: 1001, SessionCMID: 12, Source: aidOverrideSourceSheet}
			},
			in: household,
			want: aidAttribution{Level: aidLevelOverride, Method: aidMethodOverrideSheet,
				PersonCMID: 1001, SessionCMID: 12, Family: programFamilySummer},
		},
		{
			name: "staff override keeps its explicit family", members: siblings,
			setup: func(c *aidAttributionContext) {
				c.Overrides[9001] = aidOverride{Family: programFamilyBMitzvah, Source: aidOverrideSourceStaff}
			},
			in:   household,
			want: aidAttribution{Level: aidLevelOverride, Method: aidMethodOverrideStaff, Family: programFamilyBMitzvah},
		},
		{
			name: "a matched decision outranks inference", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1002, 31, enrolled}},
			setup: func(c *aidAttributionContext) {
				c.Decisions = &fakeAidDecision{match: aidAttribution{PersonCMID: 1002, SessionCMID: 31,
					Family: programFamilyBMitzvah, RequestID: "req0000000001"}}
			},
			in: household,
			want: aidAttribution{Level: aidLevelDecision, Method: aidMethodDecision, PersonCMID: 1002,
				SessionCMID: 31, Family: programFamilyBMitzvah, RequestID: "req0000000001"},
		},
		{
			name: "an override outranks a matched decision", members: siblings,
			setup: func(c *aidAttributionContext) {
				c.Overrides[9001] = aidOverride{SessionCMID: 21, Source: aidOverrideSourceStaff}
				c.Decisions = &fakeAidDecision{match: aidAttribution{SessionCMID: 11}}
			},
			in: household,
			want: aidAttribution{Level: aidLevelOverride, Method: aidMethodOverrideStaff, SessionCMID: 21,
				Family: programFamilyFamilyCamp},
		},
		{
			// Review Focus 7: outside money booked as camp aid is reclassified, not placed.
			name: "an override that only reclassifies the source leaves placement to inference", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}},
			setup: func(c *aidAttributionContext) {
				c.Overrides[9001] = aidOverride{Source: aidOverrideSourceStaff, SourceKey: "outside program award"}
			},
			in: household,
			want: aidAttribution{Level: aidLevelSession, Method: aidMethodHouseholdSingleCamper,
				PersonCMID: 1001, SessionCMID: 11, Family: programFamilySummer},
		},
		{
			// Item 4 (final review, controller ruling): a placing override that
			// names a person but no session and no family used to get an empty
			// family, which the Python program_bucket reports as "ambiguous"
			// even though the named person's own enrollments settle it.
			name:    "an override naming only a person with no active enrollment leaves the family empty",
			members: siblings, in: household,
			setup: func(c *aidAttributionContext) {
				c.Overrides[9001] = aidOverride{PersonCMID: 1001, Source: aidOverrideSourceStaff}
			},
			want: aidAttribution{Level: aidLevelOverride, Method: aidMethodOverrideStaff, PersonCMID: 1001},
		},
		{
			name:    "an override naming only a person takes that person's single-family enrollment",
			members: siblings,
			enrs:    []aidTestEnr{{1001, 11, enrolled}},
			setup: func(c *aidAttributionContext) {
				c.Overrides[9001] = aidOverride{PersonCMID: 1001, Source: aidOverrideSourceStaff}
			},
			in: household,
			want: aidAttribution{Level: aidLevelOverride, Method: aidMethodOverrideStaff, PersonCMID: 1001,
				Family: programFamilySummer},
		},
		{
			name:    "an override naming only a person leaves the family empty across two families",
			members: siblings,
			enrs:    []aidTestEnr{{1001, 11, enrolled}, {1001, 31, enrolled}},
			setup: func(c *aidAttributionContext) {
				c.Overrides[9001] = aidOverride{PersonCMID: 1001, Source: aidOverrideSourceStaff}
			},
			in:   household,
			want: aidAttribution{Level: aidLevelOverride, Method: aidMethodOverrideStaff, PersonCMID: 1001},
		},
		{
			name: "rule 3: no enrollment at all", members: siblings, in: household,
			want: aidAttribution{Level: aidLevelNone, Method: aidMethodNoEnrollment},
		},
		{
			name: "rule 3: a cancelled enrollment marks the candidate", members: siblings,
			enrs: []aidTestEnr{{1001, 11, cancelled}}, in: household,
			want: aidAttribution{Level: aidLevelNone, Method: aidMethodNoEnrollment, CandidateCancelled: true},
		},
		{
			// Item 9 (final review, tests only): 256 (withdrawn) is the other
			// aidCancelledStatusIDs member beside 32 (cancelled) -- both mark
			// CandidateCancelled the same way.
			name: "rule 3: a withdrawn enrollment marks the candidate", members: siblings,
			enrs: []aidTestEnr{{1001, 11, withdrawn}}, in: household,
			want: aidAttribution{Level: aidLevelNone, Method: aidMethodNoEnrollment, CandidateCancelled: true},
		},
		{
			name: "rule 3: waitlisted is not enrolled and not cancelled", members: siblings,
			enrs: []aidTestEnr{{1001, 11, waitlisted}}, in: household,
			want: aidAttribution{Level: aidLevelNone, Method: aidMethodNoEnrollment},
		},
		{
			name: "rules 1 and 4: a posted person narrows the candidates to that person", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1002, 21, enrolled}},
			in:   aidPostingInput{TransactionCMID: 9001, HouseholdCMID: 100, PersonCMID: 1001},
			want: aidAttribution{Level: aidLevelSession, Method: aidMethodPostedPersonSingle,
				PersonCMID: 1001, SessionCMID: 11, Family: programFamilySummer},
		},
		{
			name: "rule 4: one enrolled camper in the household", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}}, in: household,
			want: aidAttribution{Level: aidLevelSession, Method: aidMethodHouseholdSingleCamper,
				PersonCMID: 1001, SessionCMID: 11, Family: programFamilySummer},
		},
		{
			name: "rule 1: a linked second household contributes its camper", members: map[int][]int{200: {1003}},
			enrs: []aidTestEnr{{1003, 13, enrolled}},
			setup: func(c *aidAttributionContext) {
				c.Families = newAidFamilyIndex([]aidHouseholdLink{
					{HouseholdCMID: 100, FamilyKey: "hh-100", Source: aidLinkSourceAuto},
					{HouseholdCMID: 200, FamilyKey: "hh-100", Source: aidLinkSourceAuto},
				})
			},
			in: household,
			want: aidAttribution{Level: aidLevelSession, Method: aidMethodHouseholdSingleCamper,
				PersonCMID: 1003, SessionCMID: 13, Family: programFamilyQuest},
		},
		{
			name: "rule 4: duplicate attendee rows collapse to one enrollment", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1001, 11, enrolled}}, in: household,
			want: aidAttribution{Level: aidLevelSession, Method: aidMethodHouseholdSingleCamper,
				PersonCMID: 1001, SessionCMID: 11, Family: programFamilySummer},
		},
		{
			name: "rule 5: one camper in two sessions of one family", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1001, 12, enrolled}}, in: household,
			want: aidAttribution{Level: aidLevelPerson, Method: aidMethodSinglePersonMulti, PersonCMID: 1001,
				Family: programFamilySummer, CandidateFamilies: []string{programFamilySummer}},
		},
		{
			name: "rule 5: one camper across two families", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1001, 21, enrolled}}, in: household,
			want: aidAttribution{Level: aidLevelPerson, Method: aidMethodSinglePersonMulti, PersonCMID: 1001,
				CandidateFamilies: []string{programFamilyFamilyCamp, programFamilySummer}},
		},
		{
			// Impact §2.2 Task 4: a 2027 per-program description names one family.
			name: "rule 5: a single-family source places one camper enrolled in two programs", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1001, 21, enrolled}},
			in: aidPostingInput{TransactionCMID: 9001, HouseholdCMID: 100, PersonCMID: 1001,
				ImpliedFamilies: []string{programFamilyFamilyCamp}},
			want: aidAttribution{Level: aidLevelSession, Method: aidMethodSourceImplied,
				PersonCMID: 1001, SessionCMID: 21, Family: programFamilyFamilyCamp},
		},
		{
			name: "rule 5: a single-family source with two sessions in that family stays at the person", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1001, 12, enrolled}, {1001, 21, enrolled}},
			in: aidPostingInput{TransactionCMID: 9001, HouseholdCMID: 100, PersonCMID: 1001,
				ImpliedFamilies: []string{programFamilySummer}},
			want: aidAttribution{Level: aidLevelPerson, Method: aidMethodSourceImplied, PersonCMID: 1001,
				Family: programFamilySummer, CandidateFamilies: []string{programFamilySummer}},
		},
		{
			name: "rule 5: a source naming a family the camper is not in changes nothing", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1001, 21, enrolled}},
			in: aidPostingInput{TransactionCMID: 9001, HouseholdCMID: 100, PersonCMID: 1001,
				ImpliedFamilies: []string{programFamilyBMitzvah}},
			want: aidAttribution{Level: aidLevelPerson, Method: aidMethodSinglePersonMulti, PersonCMID: 1001,
				CandidateFamilies: []string{programFamilyFamilyCamp, programFamilySummer}},
		},
		{
			name: "rule 6: a single-family source on a household enrolled in several programs", members: three,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1002, 21, enrolled}, {1003, 31, enrolled}},
			in: aidPostingInput{TransactionCMID: 9001, HouseholdCMID: 100,
				ImpliedFamilies: []string{programFamilyBMitzvah}},
			want: aidAttribution{Level: aidLevelSession, Method: aidMethodSourceImplied,
				PersonCMID: 1003, SessionCMID: 31, Family: programFamilyBMitzvah},
		},
		{
			name: "rule 6: the implied family picks the one matching enrollment", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1002, 21, enrolled}},
			in: aidPostingInput{TransactionCMID: 9001, HouseholdCMID: 100,
				ImpliedFamilies: []string{programFamilyFamilyCamp}},
			want: aidAttribution{Level: aidLevelSession, Method: aidMethodSourceImplied,
				PersonCMID: 1002, SessionCMID: 21, Family: programFamilyFamilyCamp},
		},
		{
			name: "rule 6: several implied enrollments in one family", members: three,
			enrs: []aidTestEnr{{1001, 21, enrolled}, {1002, 21, enrolled}, {1003, 11, enrolled}},
			in: aidPostingInput{TransactionCMID: 9001, HouseholdCMID: 100,
				ImpliedFamilies: []string{programFamilyFamilyCamp}},
			want: aidAttribution{Level: aidLevelProgramFamily, Method: aidMethodSourceImplied,
				Family: programFamilyFamilyCamp},
		},
		{
			name: "rule 6: implied families narrow what the later rules see", members: three,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1002, 14, enrolled}, {1003, 21, enrolled}},
			in: aidPostingInput{TransactionCMID: 9001, HouseholdCMID: 100,
				ImpliedFamilies: []string{programFamilySummer, programFamilyQuest, programFamilyTeen}},
			want: aidAttribution{Level: aidLevelAmbiguous, Method: aidMethodAmbiguous,
				CandidateFamilies: []string{programFamilySummer, programFamilyTeen}},
		},
		{
			// Item 10 follow-up (controller ruling): the applicant's answer names
			// their own session, but the sibling never answered at all -- a sibling
			// with no resolving answer blocks rule 7's session branch AND its
			// person credit at the family level, since net totals group by
			// attributed_person_cm_id and a person here would still pin the
			// silent sibling's award on the answering child. See the SP4 rule-7
			// sibling ruling. Only the family is placed, no person.
			name:    "rule 7: own-session answer, but a silent sibling means only the family is placed",
			members: siblings,
			enrs:    []aidTestEnr{{1001, 11, enrolled}, {1002, 12, enrolled}},
			setup:   func(c *aidAttributionContext) { c.FAAnswersByPerson[1001] = []string{"Session 2"} },
			in:      household,
			want:    aidAttribution{Level: aidLevelProgramFamily, Method: aidMethodFAApplication, Family: programFamilySummer},
		},
		{
			// Item 10 (final review, controller ruling): the applicant's answer
			// resolves to a family they're enrolled in, but the sibling never
			// answered and is enrolled in a wholly different family -- a sibling
			// with no resolving answer blocks rule 7's family branch too, since
			// their own enrollment lies outside the answered family; see the SP4
			// rule-7 sibling ruling. Falls through rules 8-9 to ambiguous.
			name:    "rule 7: family-only answer, but a silent sibling in a different family leaves it ambiguous",
			members: siblings,
			enrs:    []aidTestEnr{{1001, 12, enrolled}, {1002, 31, enrolled}},
			setup:   func(c *aidAttributionContext) { c.FAAnswersByPerson[1001] = []string{"session  2"} },
			in:      household,
			want: aidAttribution{Level: aidLevelAmbiguous, Method: aidMethodAmbiguous,
				CandidateFamilies: []string{programFamilyBMitzvah, programFamilySummer}},
		},
		{
			name: "rule 7: two applicants each resolve, so only the family is placed", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1002, 12, enrolled}},
			setup: func(c *aidAttributionContext) {
				c.FAAnswersByPerson[1001] = []string{"Session 2"}
				c.FAAnswersByPerson[1002] = []string{"Session 3"}
			},
			in:   household,
			want: aidAttribution{Level: aidLevelProgramFamily, Method: aidMethodFAApplication, Family: programFamilySummer},
		},
		{
			name: "rule 7: an answer naming no known session is ignored", members: siblings,
			enrs:  []aidTestEnr{{1001, 11, enrolled}, {1002, 31, enrolled}},
			setup: func(c *aidAttributionContext) { c.FAAnswersByPerson[1001] = []string{"Session 9"} },
			in:    household,
			want: aidAttribution{Level: aidLevelAmbiguous, Method: aidMethodAmbiguous,
				CandidateFamilies: []string{programFamilyBMitzvah, programFamilySummer}},
		},
		{
			// Fix round 1 (task review): a sibling's answer that resolves to a family they
			// have zero enrollments in is noise, same as an answer naming no known session at
			// all -- it must not block the single-session winner.
			name:    "rule 7: a sibling's answer naming a family they are not enrolled in does not block the winner",
			members: siblings,
			enrs:    []aidTestEnr{{1001, 11, enrolled}, {1002, 21, enrolled}},
			setup: func(c *aidAttributionContext) {
				c.FAAnswersByPerson[1001] = []string{"Session 2"}
				c.FAAnswersByPerson[1002] = []string{"Mitzvah Year 1"}
			},
			in: household,
			want: aidAttribution{Level: aidLevelSession, Method: aidMethodFAApplication,
				PersonCMID: 1001, SessionCMID: 11, Family: programFamilySummer},
		},
		{
			// Fix round 1 (task review + controller ruling): a sibling's answer names a
			// session in the SAME family they are actually enrolled in, just a different
			// session of it (moved from Mitzvah Year 1 to Mitzvah Year 2). That is a real
			// second family in play, so the single-session winner must not be picked; falls
			// through the family branch (two families, not one) and rule 8 (families differ)
			// to rule 9, ambiguous.
			name:    "rule 7: a sibling's answer naming a session they moved from, in the same family, blocks the winner",
			members: siblings,
			enrs:    []aidTestEnr{{1001, 11, enrolled}, {1002, 32, enrolled}},
			setup: func(c *aidAttributionContext) {
				c.FAAnswersByPerson[1001] = []string{"Session 2"}
				c.FAAnswersByPerson[1002] = []string{"Mitzvah Year 1"}
			},
			in: household,
			want: aidAttribution{Level: aidLevelAmbiguous, Method: aidMethodAmbiguous,
				CandidateFamilies: []string{programFamilyBMitzvah, programFamilySummer}},
		},
		{
			// Item 10 (final review, controller ruling): two siblings share the
			// EXACT session an FA answer names, and the other one never answered
			// at all. That silence does not rule the silent sibling out -- they
			// occupy the very session in question just as much as the answering
			// one -- so rule 7 must not pin a person, and must not even claim
			// the family branch produced it.
			//
			// Superseded by R1a (campership-data rule7-vs-sheet-2026.md §2): every
			// active candidate here shares the exact same session (11), which R1a
			// places BEFORE rule 7 gets a chance to look at the FA answer at all --
			// the session is certain whichever sibling it was for, even though the
			// person is not. This is the case item 10 was too blunt about: it used
			// to fall all the way back to rule 8's family conclusion.
			name:    "R1a: a silent sibling in the SAME session as the answering one places the session, not the family",
			members: siblings,
			enrs:    []aidTestEnr{{1001, 11, enrolled}, {1002, 11, enrolled}},
			setup:   func(c *aidAttributionContext) { c.FAAnswersByPerson[1001] = []string{"Session 2"} },
			in:      household,
			want: aidAttribution{Level: aidLevelSession, Method: aidMethodHouseholdSingleSession,
				SessionCMID: 11, Family: programFamilySummer},
		},
		{
			// R1a's core case, isolated from rule 7's FA-answer machinery entirely
			// (no FAAnswersByPerson at all): two siblings, no answers, both enrolled
			// in exactly one shared session. The session is certain; the person is
			// not, so PersonCMID stays 0.
			name:    "R1a: two siblings enrolled in exactly one shared session place at that session, no person",
			members: siblings,
			enrs:    []aidTestEnr{{1001, 11, enrolled}, {1002, 11, enrolled}},
			in:      household,
			want: aidAttribution{Level: aidLevelSession, Method: aidMethodHouseholdSingleSession,
				SessionCMID: 11, Family: programFamilySummer},
		},
		{
			// R1a must not fire when the shared session is imagined rather than
			// real: two siblings in two DIFFERENT sessions of the same family, no
			// FA answers at all. Falls through unchanged to rule 8's family
			// conclusion, exactly as before R1a existed.
			name:    "R1a does not fire across two different sessions; rule 8 still applies",
			members: siblings,
			enrs:    []aidTestEnr{{1001, 11, enrolled}, {1002, 12, enrolled}},
			in:      household,
			want: aidAttribution{Level: aidLevelProgramFamily, Method: aidMethodHouseholdSingleFamily,
				Family: programFamilySummer},
		},
		{
			// R1a requires at least two distinct persons -- a single candidate must
			// still resolve at rule 4 (one active enrollment), never reaching R1a
			// or rule 7 at all.
			name:    "R1a does not apply to a single candidate; rule 4 still applies",
			members: siblings, enrs: []aidTestEnr{{1001, 11, enrolled}}, in: household,
			want: aidAttribution{Level: aidLevelSession, Method: aidMethodHouseholdSingleCamper,
				PersonCMID: 1001, SessionCMID: 11, Family: programFamilySummer},
		},
		{
			// Item 10 (final review, controller ruling; person credit narrowed by
			// follow-up): the silent sibling is enrolled in a DIFFERENT session of
			// the SAME family the answer named (moved on from Mitzvah Year 1 to
			// Mitzvah Year 2, never applied themselves). Unlike the same-session
			// case above, the silent sibling is not a competing claimant for the
			// exact named session, so rule 7's own family branch still fires --
			// but it may not credit a person while ANY candidate stayed silent:
			// net totals group by attributed_person_cm_id, so naming the
			// applicant here would still pin the silent sibling's award on them.
			// See the SP4 rule-7 sibling ruling.
			name:    "rule 7: a silent sibling in a different same-family session still places the family, not the person",
			members: siblings,
			enrs:    []aidTestEnr{{1001, 31, enrolled}, {1002, 32, enrolled}},
			setup:   func(c *aidAttributionContext) { c.FAAnswersByPerson[1001] = []string{"Mitzvah Year 1"} },
			in:      household,
			want: aidAttribution{Level: aidLevelProgramFamily, Method: aidMethodFAApplication,
				Family: programFamilyBMitzvah},
		},
		{
			// Item 10 (final review, controller ruling): the applicant's answer
			// names their own summer session, but the silent sibling is enrolled
			// in a wholly different program family (B*Mitzvah). That is a real
			// second family in play with no signal ruling it out, so rule 7 does
			// not apply at all -- falls through rule 8 (families differ) to
			// rule 9, ambiguous.
			name:    "rule 7: a silent sibling in a wholly different family leaves the row ambiguous",
			members: siblings,
			enrs:    []aidTestEnr{{1001, 11, enrolled}, {1002, 31, enrolled}},
			setup:   func(c *aidAttributionContext) { c.FAAnswersByPerson[1001] = []string{"Session 2"} },
			in:      household,
			want: aidAttribution{Level: aidLevelAmbiguous, Method: aidMethodAmbiguous,
				CandidateFamilies: []string{programFamilyBMitzvah, programFamilySummer}},
		},
		{
			name: "rule 8: every enrollment in one family", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1002, 12, enrolled}}, in: household,
			want: aidAttribution{Level: aidLevelProgramFamily, Method: aidMethodHouseholdSingleFamily,
				Family: programFamilySummer},
		},
		{
			name: "rule 9: families differ, so the row stays ambiguous", members: siblings,
			enrs: []aidTestEnr{{1001, 11, enrolled}, {1002, 31, enrolled}}, in: household,
			want: aidAttribution{Level: aidLevelAmbiguous, Method: aidMethodAmbiguous,
				CandidateFamilies: []string{programFamilyBMitzvah, programFamilySummer}},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			c := newAidTestContext(tc.members, tc.enrs)
			if tc.setup != nil {
				tc.setup(c)
			}
			if got := c.attribute(tc.in); !reflect.DeepEqual(got, tc.want) {
				t.Errorf("got  %+v\nwant %+v", got, tc.want)
			}
		})
	}
}

func TestNoAidDecisionMatchNeverMatches(t *testing.T) {
	t.Parallel()
	if _, ok := (noAidDecisionMatch{}).MatchDecision(aidPostingInput{TransactionCMID: 1}); ok {
		t.Fatal("the sub-project 11 hook must not match anything until decisions exist")
	}
}

// The select vocabularies in pb_migrations/1500000198_aid_postings.js, plus any migration
// that later extends one of those select fields in place (never by editing 1500000198.js,
// which is applied), must hold every value this package writes; a value missing there fails
// every save. household_single_session (R1a) is 1500000209's addition to attribution_method.
func TestAidVocabularyMatchesMigration(t *testing.T) {
	t.Parallel()
	body := ""
	for _, file := range []string{"1500000198_aid_postings.js", "1500000209_aid_postings_single_session_method.js"} {
		raw, err := os.ReadFile("../pb_migrations/" + file)
		if err != nil {
			t.Fatalf("read migration %s: %v", file, err)
		}
		body += string(raw)
	}
	values := append([]string{}, aidProgramFamilies...)
	values = append(values,
		aidLevelOverride, aidLevelDecision, aidLevelSession, aidLevelPerson, aidLevelProgramFamily,
		aidLevelAmbiguous, aidLevelNone,
		aidMethodOverrideSheet, aidMethodOverrideStaff, aidMethodDecision, aidMethodPostedPersonSingle,
		aidMethodHouseholdSingleCamper, aidMethodHouseholdSingleSession, aidMethodSinglePersonMulti,
		aidMethodSourceImplied, aidMethodFAApplication, aidMethodHouseholdSingleFamily, aidMethodNoEnrollment,
		aidMethodAmbiguous)
	for _, v := range values {
		if !strings.Contains(body, `"`+v+`"`) {
			t.Errorf("aid_postings migration does not declare %q", v)
		}
	}
}

// Who-pays spec §5: a household-level line's candidate sessions follow its FUND's program families in the POSTING's
// season (aid_fund_terms), not the line's own old implied_program_families. The fund pays for Family Camp in 2026 and
// for summer and Quest from 2027; the line's own list says Family Camp, so the 2027 placement proves the terms are
// read.
func TestAttributionUsesTheFundsFamiliesForThatYear(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	const grant = "Community Fund A Grant"
	f.paidSource(grant, "community_fund_a", programFamilyFamilyCamp)
	f.fundTerms("community_fund_a", 2026, fundSideOutside, false, programFamilyFamilyCamp)
	f.fundTerms("community_fund_a", 2027, fundSideOutside, false, programFamilyQuest, programFamilySummer)
	for _, year := range []int{2026, 2027} {
		seedAidSiblings(f, year) // 1001 in summer session 11, 1002 in Family Camp session 21
	}
	f.txn(9026, 2026, -300, aidCategoryFinancialAssistance, grant, 100, 0, 0, false)
	f.txn(9027, 2027, -300, aidCategoryFinancialAssistance, grant, 100, 0, 0, false)

	f.run("", 2026)
	f.run("", 2027)

	for txn, want := range map[int]struct {
		person, session int
		family          string
	}{9026: {1002, 21, programFamilyFamilyCamp}, 9027: {1001, 11, programFamilySummer}} {
		p := f.posting(txn)
		if p.GetString("attribution_method") != aidMethodSourceImplied ||
			p.GetInt("attributed_person_cm_id") != want.person || p.GetInt("attributed_session_cm_id") != want.session ||
			p.GetString("program_family") != want.family {
			t.Errorf("%d must follow its fund's families for its season to session %d: %v", txn, want.session,
				p.FieldsData())
		}
	}
}

// A not_aid or undecided line has no fund, so no families: its household-level line is placed exactly as a line
// with an empty list is today (rules 7-9), whatever its own old implied_program_families say.
func TestAttributionGivesALineWithNoFundNoFamilies(t *testing.T) {
	t.Parallel()
	f := newAidFixture(t)
	seedAidSiblings(f, 2026)
	f.paidSource("Undecided Outside Grant", "", programFamilyFamilyCamp)
	f.paidSource("Placeholder Credit", aidPayerNotAid, programFamilyFamilyCamp)
	f.txn(9001, 2026, -300, aidCategoryFinancialAssistance, "Undecided Outside Grant", 100, 0, 0, false)
	f.txn(9002, 2026, -300, aidCategoryFinancialAssistance, "Placeholder Credit", 100, 0, 0, false)

	f.run("", 2026)

	for _, txn := range []int{9001, 9002} {
		p := f.posting(txn)
		if p.GetString("attribution_level") != aidLevelAmbiguous ||
			!slices.Equal(aidJSON(t, p, "candidate_program_families"),
				[]string{programFamilyFamilyCamp, programFamilySummer}) {
			t.Errorf("%d has no fund and must stay ambiguous across both families: %v", txn, p.FieldsData())
		}
		if slices.Contains(aidJSON(t, p, "flags"), aidFlagImpliedProgramMismatch) {
			t.Errorf("%d has no fund families to mismatch", txn)
		}
	}
}
