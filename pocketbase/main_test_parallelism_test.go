package main

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

// The Go suite was, for its whole history, the longest job in CI: `go test
// -race ./...` ran ~390s of a ~400s critical path. Almost none of that was test
// volume. The race detector costs ~4.5x and it used to pay that entirely
// serially -- the tree had exactly one t.Parallel() in it, inside a subtest, so
// no two top-level tests ever overlapped.
//
// This guard is what keeps that from coming back one test at a time. A newly
// added serial test does not fail anything, does not show up in review, and
// costs a few seconds forever; a hundred of them put the job back where it
// started. So sync/ and lodging/ -- the two packages that carried ~430s of the
// ~470s -- are held to the rule here, and the tests that genuinely cannot be
// parallel are listed below with the reason rather than left to look like an
// oversight.
var parallelGuardPackages = []string{"sync", "lodging"}

// serialGroups names every top-level test allowed to skip t.Parallel(),
// grouped by the reason it cannot be parallel.
//
// Adding a line here is a real cost, so it needs a real reason. Only two
// exist:
//
//   - t.Setenv: the testing package panics outright on Setenv+Parallel, since
//     the environment is process-global and a parallel test would leak its
//     value into whatever else is running. Threading the value through the
//     code under test instead of reading os.Getenv is the fix, not this list.
//   - a package-level variable the test swaps: same problem, caught by -race
//     rather than by a panic.
//
// Grouping rather than one entry per test is not only shorter -- it puts the
// reason somewhere a reader will actually read it, and makes a group that has
// grown suspiciously long visible as such.
var serialGroups = []struct {
	pkg    string
	reason string
	tests  []string
}{
	{
		pkg:    "sync",
		reason: "t.Setenv: INTERNAL_API_SECRET is read per call by fastapi.NewInternalRequest",
		tests:  []string{"TestInternalCallsCarryTheSharedSecret"},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: exercises CAMPMINDER_SEASON_ID parsing itself",
		tests: []string{
			"TestParseSeasonYear_Valid",
			"TestPrimarySeasonRule",
			"TestPrimarySeasonOverrideWins",
			"TestPrimarySeasonOverrideInvalidStillErrors",
			"TestSyncedSeasons",
			"TestParseSeasonYearUsesTheRule",
			"TestMissingSeasonEnvIsNotAMissingVar",
			"TestParseSeasonYear_NonNumeric",
			"TestParseSeasonYear_BelowRange",
			"TestParseSeasonYear_AboveRange",
			"TestParseSeasonYear_Boundaries",
			"TestActiveSeasonYearFailsClosedWhenUnset",
			"TestExportFilterNilVersusEmpty",
			"TestExportGlobalsOnCurrentYearOnly",
			"TestAnExportThatChangedNothingDeletesTheRetiredColumnsFromEverySeason",
			"TestAnExportThatChangedNothingDeletesTheRetiredTabsFromEverySeason",
			"TestAnOldSeasonsExportDeletesTheRetiredColumnsFromItsOwnWorkbookOnly",
			"TestAnOldSeasonsExportLeavesTheOtherSeasonsWorkbooksAlone",
			"TestDeletingRetiredTabsKeepsAFailureStoredMeanwhile",
			"TestNightlyWritesTheTabsTheHourlyRunChanged",
			"TestSundayExportWritesEveryTabOfBothSeasons",
			"TestSundayRunIsBusyBetweenItsTwoSeasons",
			"TestSyncFailsWhenAYearTabFailsAndCountsAGlobalsOne",
			"TestSyncGlobalsFailureIsSoftYearDataFailureIsHard",
			"TestHandleMultiWorkbookExportDefaultBranchResetsYear",
			"TestHandleMultiWorkbookExportDefaultBranchClearsFilter",
			"TestHandleMultiWorkbookExportDefaultBranchResetsDryRun",
			"TestHandleMultiWorkbookExportDefaultBranchUsesTheSeasonNotTheWallClock",
			"TestHandleMultiWorkbookExportYearsValidationBoundsBySeasonNotWallClock",
			"TestHandleMultiWorkbookExportExportsTheViewedPriorSeason",
			"TestTheExportButtonStartsOneExportAtATime",
			"TestTheExportButtonFilesItsRunUnderTheSeasonItWrote",
			"TestASeasonExportsRunReportsItsOwnResult",
			"TestAQueuesExportWaitsForTheButtons",
			"TestACancelledQueueStopsWaitingForTheButtonsExport",
			"TestStandaloneRunClearsTheFilter",
			"TestStandaloneRunResetsYear",
		},
	},
	{
		// #2289 review: the eight orphan-sweep tests migrated onto
		// s.ActiveSeasonYear so they could run in parallel, but that left the
		// #2028 year gate itself (year != active) and production's actual
		// CAMPMINDER_SEASON_ID fallback path with zero direct coverage --
		// s.ActiveSeasonYear always overrides both in every other test in this
		// file. These two drive Sync() with ActiveSeasonYear left at 0, so
		// they need the real environment variable.
		pkg:    "sync",
		reason: "t.Setenv: CAMPMINDER_SEASON_ID drives the #2028 gate itself, not the ActiveSeasonYear override",
		tests: []string{
			"TestLodgingAssignmentsSyncSkipsOrphanSweepWhenSeasonUnresolvable",
			"TestLodgingAssignmentsSyncDeletesOrphansViaEnvFallback",
		},
	},
	{
		// kindred#2759: the job's default fetcher reads JOTFORM_API_KEY itself;
		// this test pins that a blank key fails the run with ErrNoAPIKey.
		pkg:    "sync",
		reason: "t.Setenv: exercises the JOTFORM_API_KEY read itself",
		tests: []string{
			"TestJotformSyncWithoutAKeyFailsLoudly",
			"TestJotformJobRunsDailyWhenAKeyIsConfigured",
			"TestSecondarySeasonDailyQueue",
		},
	},
	{
		// The adult aid Google Form pull's gate reads GOOGLE_SHEETS_ENABLED and
		// AID_GOOGLE_FORM_IDS itself.
		pkg:    "sync",
		reason: "t.Setenv: exercises the aid Google Form gate's environment read itself",
		tests: []string{
			"TestAidGoogleFormGateNeedsGoogleAndAFormID",
			"TestExportFilterAddsTheHourlyJobsTabs",
		},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: asserts the CAMPMINDER_SEASON_ID fallback specifically",
		tests: []string{
			"TestReconcileLifecycleSync_FallsBackToSeasonEnv",
			"TestReconcileLifecycleSync_RejectsMissingYearEnv",
		},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: the family-camp session guard resolves the year via ParseSeasonYear",
		tests: []string{
			"TestHandleRefreshFamilyCampRejectsNonFamilySession",
		},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: PROCESS_REQUESTS_TIMEOUT_MINUTES",
		tests:  []string{"TestGetProcessRequestsTimeout"},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: IS_DOCKER drives ResolveUnifiedSyncServices' process_requests append",
		tests:  []string{"TestCurrentYearDefaultSyncStillRejectsDryRun"},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: API_URL points at a per-test httptest server",
		tests: []string{
			"TestBuildNormalizationLookupCompositeKeyDedup",
			"TestNotifyAPIRunCompletedWaitsForTheAPIToAnswer",
			"TestInvalidateAPICachesNamesTheJobAndReportsFailure",
			"TestProcessRequestsSaysHowManyWereNotSaved",
		},
	},
	{
		// campminder.NewClient reads CAMPMINDER_PRIMARY_KEY from the environment
		// (same reason as the block below), so building the real client this
		// test needs for GetSeasonID() costs a t.Setenv.
		pkg:    "sync",
		reason: "t.Setenv: campminder.NewClient reads CAMPMINDER_PRIMARY_KEY",
		tests: []string{
			"TestAttendeesLogStatusChangeDryRunWritesNothing",
			"TestAttendeesOrphanSweep_SurvivesReplay",
			"TestAttendeesSweepRetiresAClosedSeasonsStaleEnrollment",
			"TestAttendeesUpsertUnretiresAReturnedEnrollmentInAnOpenSeason",
			"TestProcessAssignment_MissingPersonID_IsRejected",
			"TestProcessAssignment_SaveFailure_IsInfraError",
			"TestProcessEnrollment_MissingSessionID_IsRejected",
			"TestProcessEnrollment_SaveFailure_IsInfraError",
			"TestAnUncollectedQuestionIsSkippedAndItsStoredAnswersAreKept",
			"TestARefusedSweepFailsTheRun",
			"TestAnUnreadableSweepFailsTheRun",
			"TestAnEmptyListNeverClearsItsTable",
			"TestBootedRemovedTagKeepsItsPeople",
			"TestARefusedListLeavesTheJobsOtherListsStored",
			"TestUncollectedQuestionsDoNotVouchForTheRestOfTheList",
			"TestRejectedRowsOfOneListDoNotExcuseAnotherEmptyOne",
			"TestARefusedDivisionParentWriteFailsTheRun",
			"TestASessionThatLosesItsParentLosesItInKindredToo",
			"TestAnUnreadableSessionLookupFailsTheAttendeesSweep",
			"TestAnAmbiguousWeekendKeepsTheStoredParent",
			"TestAnUnreadableTableStopsTheRunBeforeItWrites",
			"TestAnUnreadableSecondReadOfHouseholdsFailsThePersonsRun",
			"TestAnUnreadableLookupStopsTheAttendeesRun",
			"TestAFailedLookupIsNotAMissingRow",
			"TestAMissingRowGoesOnAsBefore",
			"TestAFailedRowLeavesTheRestOfItsPlanStored",
			"TestADeletedSessionIsForgottenByTheNextBunkPlansRun",
			"TestAStatusChangeIsKeptOnceWhenItsSaveFails",
			"TestABunkPlanSentTwiceIsNotTakenForAnotherPlan",
			"TestBunkAssignmentsSync_SendsEachPlanNumberOnce",
			"TestBunkAssignmentsSync_StoresTheSameHoweverManyPlansTheSeasonHas",
			"TestBunkAssignmentsSync_AnEmptyPageBeforeTheEndStoresAndSweepsNothing",
			"TestBunkAssignmentsSync_ARefusedRequestStoresAndSweepsNothing",
			"TestPersonsSync_ARefusedRequestStoresAndSweepsNobody",
			"TestPersonsSync_ARunStoppedWhileWritingStillLinksEveryone",
			"TestPersonsSync_AnAnswerWithNobodyRetiresNoHousehold",
			"TestPersonsSync_APartWithNobodyStoresAndRetiresNobody",
			"TestAShortListWritesAndSweepsNothing",
			"TestAShortSmallListWritesAndSweepsNothing",
			"TestMoreBunksThanOnePageAreAllStored",
			"TestAShortListOfAnswersWritesAndSweepsNothingOfTheirOwner",
			"TestPersonsSync_TheLastTwoPeopleOfALongListCanBeGone",
			"TestTheSessionsSyncCarriesNamesAfterItWrote",
			"TestAFailedLookupAndARefusedSweepAreBothNamed",
			"TestADivisionThatLosesItsParentLosesItInKindredToo",
			"TestADivisionThatMovesIsCountedOnce",
			"TestCustomValuesSyncClearsOnlyWhatCampMinderAnswered",
			"TestTheDefinitionSweepKeepsAnUncollectedQuestion",
			"TestTheDefinitionsSyncRemembersARename",
			"TestPersonCustomFieldValuesSync_CompletionLogUsesBoundedJobName",
			"TestHouseholdCustomFieldValuesSync_CompletionLogUsesBoundedJobName",
			"TestAStaffFieldClearedInCampMinderIsClearedInKindred",
			"TestAStaffFieldKindredCannotPlaceIsLeftAlone",
			"TestSomeoneWhoLeftKeepsTheirLastCabinAndDivision",
		},
	},
	{
		// These four drive deleteOrphans, which reads the season through
		// s.Client.GetSeasonID(). Client is a concrete *campminder.Client and
		// campminder.NewClient reads CAMPMINDER_PRIMARY_KEY from the
		// environment, so building one costs a t.Setenv.
		//
		// The guard's own advice applies here -- threading the key through
		// NewClient instead of reading os.Getenv would parallelise all four --
		// but that is an edit to the production CampMinder constructor, and it
		// does not belong in a bunk-assignment protection fix. Tracked rather
		// than smuggled in.
		//
		// The three tests in this file that do NOT sweep need no client and
		// are parallel.
		pkg:    "sync",
		reason: "t.Setenv: campminder.NewClient reads CAMPMINDER_PRIMARY_KEY",
		tests: []string{
			"TestProtectThenSweepOrphans_DismissedStaffAssignmentSurvivesSweep",
			"TestProtectThenSweepOrphans_ProtectionFailureAbortsSweep",
			"TestProtectThenSweepOrphans_ProtectionSuccessStillSweeps",
			"TestProtectThenSweepOrphans_SessionLookupFailureAbortsSweep",
			"TestProtectThenSweepOrphans_SweepRefusalIsCountedAndReturned",
		},
	},
	{
		// handleUnifiedSync and processQueuedSyncs both call ParseSeasonYear(), which reads
		// CAMPMINDER_SEASON_ID directly via os.Getenv -- these HTTP- and queue-level dry_run
		// tests (kindred#2334) need a deterministic season to resolve their year=2025 requests
		// against, so each sets it with t.Setenv.
		pkg:    "sync",
		reason: "t.Setenv: CAMPMINDER_SEASON_ID makes handleUnifiedSync's year resolution deterministic",
		tests: []string{
			"TestHandleUnifiedSyncRejectsUnsupportedDryRun",
			"TestHandleUnifiedSyncRejectsUnroutedService",
			"TestHandleUnifiedSyncAcceptsARoutedService",
			"TestHandleUnifiedSyncImmediatePathEchoesDryRun",
			"TestHandleUnifiedSyncQueuedPathEchoesDryRun",
			"TestProcessQueuedSyncsUnifiedHonorsDryRun",
		},
	},
	{
		// captureSweepLogs (orphan_sweep_test.go) swaps slog's default handler,
		// which is process-global -- the exact second reason this list exists,
		// and the same one already recorded for lodging's captureLogs below.
		//
		// It slipped through because slog.SetDefault is internally atomic, so
		// -race sees nothing: the corruption is logical, not a data race. Two
		// of these tests assert on the ABSENCE of a log line, so a parallel
		// sibling that grabs the global mid-run writes its output into the
		// wrong buffer and the assertion reads someone else's sweep. Measured
		// on `go test ./sync/ -run TestBaseDeleteOrphans`: 2 failures in 12
		// runs with three parallel capturers, 0 in 36 with these serial.
		pkg:    "sync",
		reason: "captureSweepLogs swaps the process-global slog default",
		tests: []string{
			"TestBaseDeleteOrphansCountsOnlyCompletedDeletes",
			"TestBunkRequestsSync_HeldCleanupSaysWhy",
			"TestBunkRequestsSync_AnOlderFileIsRefusedWithBothUploadTimes",
			"TestBaseDeleteOrphansFromPreloadedCountsOnlyCompletedDeletes",
			"TestBaseDeleteOrphansWarnsWhenNothingCanBeKeyed",
			"TestClosedSeasonDryRunRetiresNothingButLogsAndCountsIt",
			"TestClosedSeasonSweepKeepsAReferencedOrphanAndSaysWhy",
			"TestClosedSeasonSweepRetiresAnUnreferencedOrphanAndLogsIt",
			"TestFamilyCampSweepLogsProtectedNamelessAdultsFor2018",
			"TestGateVerdictWarnsOnUnrecognizedAnswerWithoutLoggingIt",
			"TestHistoryAttributionUnparseableSourceTimeFallsBackToObservedAt",
			"TestIsDuplicateStaffStatus",
			"TestTransformPersonNoCamperDetailsWarnsAndCounts",
			"TestTransformPersonNoCamperDetailsStaffOnlyIsQuiet",
			"TestRecordNotReturnedSplitsCampersFromStaff",
			"TestLoadPersonCustomValuesCountsAndLogsUnmappedAppFields",
			"TestLoadPersonCustomValuesCountsAndLogsUnmappedFields",
			"TestLoadPersonCustomValuesNoDiscardsMeansNoWarnAppLog",
			"TestLoadPersonCustomValuesNoDiscardsMeansNoWarnLog",
			"TestLoadPersonCustomValuesRoutesTheFourLive2026FieldsAndDoesNotSkipThem",
			"TestProcessAdultsLogsHowManyFormsItSwapped",
			"TestStaffApplicationsSyncLogsStaffGateDropsOnce",
			"TestStaffVehicleInfoSyncLogsStaffGateDropsOnce",
			"TestStrandedAssignmentCleanupDryRunLodgingLogReportsSimulatedSweep",
			"TestAidPostingsSyncWarnsWhenTransactionsLastRunFailed",
			"TestStrandedAssignmentCleanup_ProdAuditLogCapsTheRecordSample",
			"TestAidPostingsSyncSkipsTheLedgerTickOnStaleInput",
			"TestAFailedNightlyThenASuccessfulManualRunForAnotherYearStillSkips2026",
			"TestAFailedManualRunForAnotherYearDoesNotSkipACoveredSeason",
			"TestAWedgedAPIDelaysPublishingOnlyUntilTheTimeout",
			"TestPersonsSweepsKeepEverythingOnAReplay",
			"TestReplayKeepsBaseSweepsAndStillSweepsAttendees",
			"TestFamilyCampClosedSeasonKeepsOrphanedDerivedRows",
			"TestFamilyCampSyncReportsAnUnknownQuestionByNameOnly",
			"TestCustomValuesSweepsKeepOnAClosedSeason",
			"TestFinancialAidApplicationsSweepKeepsOnAClosedSeason",
			"TestKeptSweepsStillReportACollapse",
			"TestClosedSeasonRunsLogTheUpdatesTheyLeft",
		},
	},
	{
		// registryBasePath / registryAbsoluteRoots (lodging/registry.go) are
		// the only true data races the detector found when the whole tree was
		// made parallel at once: withRegistryBasePath writes them, and every
		// other registry test reads them through the path resolver.
		//
		// Leaving the writers serial is enough to fix it, and costs nothing:
		// Go runs every non-parallel test to completion before releasing the
		// parallel ones, so these finish and restore the globals before any
		// reader starts.
		pkg:    "lodging",
		reason: "swaps the registryBasePath / registryAbsoluteRoots globals",
		tests: []string{
			"TestRegistryFilePresentTrueWhenFileExistsUnderWorkingDirectory",
			"TestRegistryFilePresentTrueViaAbsoluteRoot",
			"TestRegistryFilePresentFalseWhenNoConfigAnywhere",
			"TestSeedRegistryResolvesConfigUnderTheWorkingDirectory",
			"TestSeedRegistryResolvesAbsoluteConfigRoot",
			"TestSeedRegistryWithNoConfigAnywhereIsANoOp",
			"TestSeedRegistryFileErrorIsNotTaggedAsARowCheckFailure",
			"TestClassifyShareability",
			// kindred#2451: these three reach the same globals (the last two
			// via withYearFixtureRegistry -> withRegistryBasePath) and were
			// still running t.Parallel() -- that gap is what let
			// TestSeedRegistryLeavesNothingBehindWhenAPassFails observe
			// another test's temp tree and fail with "0 units after the
			// retry; want 2" instead of a race report.
			"TestSeedRegistryStampsTheSeason",
			"TestFindByCodeAndYearIgnoresOtherYears",
			"TestSeedRegistryLeavesNothingBehindWhenAPassFails",
		},
	},
	{
		// The Family Camp roster stamps its tab name -- and computes ages -- in
		// Pacific time whatever TZ says (kindred#2433; owner, 2026-12-22). TZ is
		// process-global, so these three have to set it for real to prove it is
		// ignored. The export path takes an injected clock precisely so that only
		// the timezone tests need this, not the other twelve.
		pkg:    "sync",
		reason: "t.Setenv: sets TZ to prove camp time ignores it",
		tests: []string{
			"TestCampLocationDefaultsToPacific",
			"TestCampLocationIsPacificWhateverTZSays",
			"TestRosterExportStampsAgesInCampLocalTime",
		},
	},
	{
		// google.IsEnabled() reads GOOGLE_SHEETS_ENABLED from the process
		// environment, and this test asserts that a staff-triggered export
		// REFUSES when it is off rather than degrading silently as the sync path
		// does. There is no seam short of the env var: IsEnabled is what the
		// production constructor calls.
		pkg:    "sync",
		reason: "t.Setenv: GOOGLE_SHEETS_ENABLED drives the export's refusal itself",
		tests: []string{
			"TestNewRosterExporterForAppRefusesWhenSheetsIsDisabled",
		},
	},
	{
		// The Google write guard reads GOOGLE_SHEETS_ENABLED, IS_DOCKER and the dev
		// opt-in from the process environment, and two of these capture slog.
		pkg:    "sync",
		reason: "t.Setenv: exercises the Google write guard's environment read itself",
		tests: []string{
			"TestTheLiveContainerRegistersAndQueuesTheExport",
			"TestADevCheckoutWithSheetsOnNeitherRegistersNorQueuesTheExport",
			"TestADevCheckoutThatOptsInRegistersTheExport",
			"TestStaffExportRoutesRefuseOnADevCheckout",
			"TestWhoMayStartAndStopSyncs",
			"TestTheExportButtonRunsOnTheLiveContainer",
			"TestRosterExporterRefusesOnADevCheckout",
			"TestRosterExporterBuildsOnTheLiveContainer",
		},
	},
	{
		// GOOGLE_SHEETS_AUTO_EXPORT is read from the process environment beside the variables
		// above, and these set the season clock (withNow) too.
		pkg:    "sync",
		reason: "t.Setenv: exercises the paused export's environment read itself",
		tests: []string{
			"TestAPausedExportIsRegisteredButInNoAutomaticQueue",
			"TestAPausedExportNeverRunsByItself",
			"TestPausingTheExportKeepsTheAidFormPull",
			"TestAPausedExportByHandStartsFromNothing",
			"TestAPausedExportByHandCatchesUpOnEverything",
			"TestAPausedExportIsNotReportedAsWaiting",
		},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: IS_DOCKER drives the process_requests Gate in cadenceQueue",
		tests:  []string{"TestDailyQueueDerivation", "TestDailyQueueGate"},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: IS_DOCKER and GOOGLE_SHEETS_ENABLED drive Gate filtering in the derived queues themselves",
		tests:  []string{"TestExportRunsExactlyOnceInAFullRun", "TestUnifiedRunDerivation"},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: newExportWithFakeWriter's CAMPMINDER_SEASON_ID",
		tests:  []string{"TestSingleServiceUnifiedRunExportsEverything"},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: GOOGLE_SHEETS_ENABLED and IS_DOCKER drive Gate filtering in the derived daily queue",
		tests:  []string{"TestExportRunsExactlyOnceInADailyRun"},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: CAMPMINDER_PRIMARY_KEY (campminder.NewClient) and newExportWithFakeWriter's CAMPMINDER_SEASON_ID",
		tests: []string{
			"TestHistoricalRunSetsTheExportsYear",
			"TestCurrentYearRunResetsAStaleExportYear",
		},
	},
	{
		pkg: "sync",
		reason: "t.Setenv: CAMPMINDER_PRIMARY_KEY (campminder.NewClient) builds the boot-time client; " +
			"InitializeSyncServices reads CAMPMINDER_* itself",
		tests: []string{
			"TestHistoricalReplayRunsYearScopedFamilyCampVariants",
			"TestHistoricalReplayTransactionsAreSingleSeason",
			"TestInitializeSyncServicesRegistersRollingTransactions",
		},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: CAMPMINDER_SEASON_ID drives runSyncAndWait's own season resolution",
		tests: []string{
			"TestRunSyncAndWaitSetsYearFromOrigin",
			"TestRunSyncAndWaitLeavesYearUnsetRatherThanAbortingTheBatch",
			"TestDailyQueueRunsAidPostingsOverTheSeasonWindow",
		},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: GOOGLE_SHEETS_ENABLED and newExportWithFakeWriter's CAMPMINDER_SEASON_ID",
		tests: []string{
			"TestWeeklySyncResetsAStaleExportYear",
			"TestDryRunFullRunSkipsExportVisibly",
		},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: GOOGLE_SHEETS_ENABLED drives multi_workbook_export's Gate in GetWeeklySyncJobs",
		tests: []string{
			"TestWeeklySyncJobsGatesExportOnGoogleEnabled",
			"TestWeeklySyncJobsGatesExportOnGoogleDisabled",
			"TestWeeklySyncJobsCount",
			"TestWeeklySyncServices",
		},
	},
	{
		pkg: "sync",
		reason: "t.Setenv (CAMPMINDER_SEASON_ID, CAMPMINDER_PRIMARY_KEY) and swaps the season clock nowFn: " +
			"the closed-season freeze's rule and the paths it reaches",
		tests: []string{
			"TestIsClosedSeason",
			"TestClosedSeasonFreezeReachesEveryPathThatReReadsAClosedSeason",
			"TestClosedSeasonSessionNameFreezeReachesEveryPath",
		},
	},
	{
		pkg:    "sync",
		reason: "t.Setenv: CAMPMINDER_PRIMARY_KEY (campminder.NewClient) builds a season's client",
		tests: []string{
			"TestServicesForYearClonesTheClientForTheSeason",
			"TestBunkRequestsIsANoOpForASeasonWithNoUpload",
			"TestScopedCustomValuesAreANoOpForASeasonWithNoWeekends",
		},
	},
	{
		pkg: "sync",
		reason: "t.Setenv (CAMPMINDER_SEASON_ID, API_URL) and swaps the season clock nowFn: " +
			"the sync run controls (Cancel, the queue, each button's season)",
		tests: []string{
			"TestRunSyncWithCustomValuesHasTimeToFinish",
			"TestAQueuedPhaseHasTheSameTimeAsAPressedOne",
			"TestARunThatStopsEarlySaysWhatNeverRan",
			"TestCancellingDuringTheLastJobLeavesNothingBehind",
			"TestCancelStopsTheNightly",
			"TestACancelledNightlyIsNotLoggedAsAFailure",
			"TestAfterCancelTheJobsThatWillNotRunStopReadingAsNext",
			"TestCancelDuringLastSeasonsPassLeavesThisSeasonComplete",
			"TestCancelledStaffRunHoldsTheQueueUntilItsJobEnds",
			"TestARunThatEndsBesideAnotherLeavesItRunning",
			"TestSyncStatusCarriesCancelAndTheStoppedRuns",
			"TestAQueuedSyncStartsWhenTheCardAheadOfItEnds",
			"TestACardsDebugLastsForItsRun",
			"TestAQueuedSyncStartsAfterADerivedOrCustomValuesCard",
			"TestNoQueuedSyncStartsBetweenARefreshsSteps",
			"TestARefreshIsNeverMadeToWait",
			"TestAQueuedSyncStartsAfterAPhaseRunOutOfTime",
			"TestTheSundayCustomValuesPassHoldsTheQueue",
			"TestAQueuedSyncStartsAfterProcessRequestsOrAnUpload",
			"TestAnUploadWithNothingInItsWayStarts",
			"TestAnUploadDuringARunIsQueuedForItsSeason",
			"TestASecondUploadIsQueuedBehindTheFirst",
			"TestAnUploadInAGapOfAnotherIsQueued",
			"TestAnUploadWhoseProcessingFindsTheJobTakenGoesBackInTheQueue",
			"TestAnUploadDoesNotClearUnchangedAnswers",
			"TestSyncStatusCarriesTheEnrollmentHold",
			"TestSyncStatusCarriesTheRenamesForAnAdmin",
			"TestRefreshBunkingRunsTheSeasonOnScreen",
			"TestTheFinancialTransactionsCardLeavesARecordForLastSeason",
		},
	},
	{
		// The season rule reads CAMPMINDER_SEASON_ID and the package-level clock nowFn; these
		// pin the clock to a date past the Oct 15 rollover (withNow) and clear the override.
		pkg:    "sync",
		reason: "t.Setenv (CAMPMINDER_SEASON_ID, API_URL) and swaps the season clock nowFn",
		tests: []string{
			"TestRequestProcessorSendsItsOwnYearNotThePrimary",
			"TestDailySyncRunsPrimaryThenPriorSeason",
			"TestHistoricalSeasonsIsEveryOlderSeasonNewestFirst",
			"TestAllSeasonsResyncRunsTheSourceJobsForEveryOlderSeason",
			"TestAllSeasonsResyncWaitsForARunningQueue",
			"TestAllSeasonsResyncRefusesASecondRun",
			"TestAllSeasonsResyncHoldsTheQueuesUntilItEnds",
			"TestAllSeasonsHoldCountsAsBusyForTheAPI",
			"TestAllSeasonsHoldWaitsForAQueueThatClaimedFirst",
			"TestPhaseRunAndAllSeasonsHoldExcludeEachOther",
			"TestIndividualRunAdmissionAndAllSeasonsHoldExcludeEachOther",
			"TestQueuedIndividualRunWaitsForTheAllSeasonsHold",
			"TestPriorSeasonPassNeverSwapsTheRegistry",
			"TestPriorSeasonFailureLeavesPrimaryRecorded",
			"TestSyncRunsRowsCarryTheirSeason",
			"TestHourlyRunCollidingWithAPriorSeasonRunIsRefusedNotMisfiled",
			"TestHourlyRunDuringAManualPriorSeasonRunSyncsThePrimary",
			"TestManualPriorSeasonRunLeavesTheRegistryAsItFoundIt",
			"TestPrimaryPassFollowsTheRolloverWithoutARestart",
			"TestEveryScheduledRunMovesThePrimaryClient",
			"TestOrphanSweepRunsForThePriorSyncedSeason",
			"TestOrphanSweepStillSkipsAnOlderSeason",
			"TestWeeklyExportCoversBothSeasonsButCustomValuesStayPrimary",
			"TestIndividualSyncForThePriorSeasonRunsThatSeason",
			"TestIndividualSyncWithoutAYearRunsThePrimary",
			"TestIndividualSyncRejectsASeasonOutsideTheSyncedPair",
			"TestQueuedIndividualSyncRemembersItsSeason",
			"TestRunPhaseForThePriorSeasonRunsThatSeason",
			"TestRunPhaseForThePrimaryStillRunsTheRegisteredInstances",
			"TestQueuedRunPhaseForThePriorSeasonRunsThatSeason",
			"TestRunPhaseRefusesAClosedSeasonsCampMinderPhases",
			"TestRunPhaseAllowsAClosedSeasonsLocalPhases",
			"TestRunPhaseAllowsTheSyncedSeasonsSourcePhase",
			"TestRunPhaseRefusesAClosedSeasonWhileTheQueueIsBusy",
			"TestQueuedRunPhaseForAClosedSeasonIsDropped",
			"TestQueuedRunPhaseRefusedWhenTheRolloverLandsWhileItWaits",
			"TestRunPhaseRefusesAFutureSeasonsCampMinderPhases",
			"TestRunPhaseRefusalNamesABadSeasonSetting",
			"TestRefreshFamilyCampForPriorSeasonRunsTheWholeChainInThatSeason",
			"TestPersonCustomValuesOnDemandHonoursYear",
			"TestUnifiedRunForThePriorSeasonIncludesSyncedSeasonsOnlyJobs",
			"TestDetermineUploadYearRejectsAnInvalidYear",
			"TestDetermineUploadYearKeepsThePriorSeason",
			"TestBunkRequestsUploadForThePriorSeasonSyncsThatSeason",
			"TestSyncStatusNamesEachSeasonsUpload",
			"TestStatusAndImportGuardReadTheSameUploads",
			"TestBunkRequestsSync_AnOlderExportStaffUploadAgainRuns",
			"TestUploadMetadataKeepsEachSeasonsUploadTime",
			"TestBunkRequestsUpload_FailsWhenItsTimeCannotBeRecorded",
			"TestBunkRequestsUpload_RefusesAFileThatLeavesOutMostCampers",
			"TestBunkRequestsUpload_CampersWhoLeftDoNotCountAsMissing",
			"TestProcessRequests_StandsDownWithARefusedFile",
			"TestProcessRequestsRouteProcessesTheViewedSeason",
			"TestPlainProcessRequestsIsNotRecordedAsForced",
			"TestAdminForcedProcessRequestsRunsAndIsRecorded",
			"TestSeasonStatusFields",
			"TestTwoSeasonDailyRunKeepsEachSeasonsLastRunApart",
			"TestPrimaryCardsStayFinishedDuringThePriorSeasonPass",
			"TestManualRunOfThePriorSyncedSeasonIsNotHistorical",
			"TestHourlyNeverWritesAnEnrollmentSnapshot",
			"TestHourlySyncRunsTheQueueForBothSeasons",
			"TestHourlySyncKeepsGoingAfterAFailedJob",
			"TestHourlySyncYieldsToARunningQueue",
			"TestRunDailySync_WaitsForInFlightHourlyRun",
			"TestRunDailySync_HourlyWaitIsBoundedAndCtxAware",
			"TestRunDailySync_WaitingNightlyCutsTheHourlyRunShort",
			"TestHourlySyncSkipsItsPriorSeasonPassWhenAQueueStarts",
			"TestHourlySyncRefusesASecondRun",
			"TestScheduledHourlySkipsTheNightlyWindow",
			"TestScheduledHourlyRunsTheStaffQueueAfterwards",
			"TestStaffRunsQueueWhileTheHourlyRuns",
			"TestEveryScheduledRunStartsTheStaffQueueAfterwards",
			"TestHourlyRunSweepsNothing",
			"TestNightlyRunStillSweeps",
			"TestHourlyRunKeepsOrphansWhenItStopsWaiting",
			"TestRefusedHourlyStartLeavesTheRunningInstanceAlone",
			"TestHandleUnifiedSyncSkipRefusesAnUnknownJob",
			"TestHandleUnifiedSyncSkipRefusesASyncedSeason",
			"TestHandleUnifiedSyncSkipRefusesARunOfNothing",
			"TestHistoricalReplaySkipsTheNamedJobs",
			"TestQueuedHistoricalReplaySkipsTheNamedJobs",
			"TestHandleUnifiedSyncDryRunChecksThePostSkipList",
			"TestHistoricalReplayKeepsSessionAndPersonOrphans",
			"TestClosedSeasonRunKeepsCustomValuesAndDerivedOrphans",
			"TestFamilyCampSyncKeepsAClosedSeasonsOrphansWithoutTheSwitch",
			"TestFASyncKeepsAClosedSeasonsOrphansWithoutTheSwitch",
			"TestSeasonInstanceKeepsAClosedSeason",
			"TestRunWrappersSwitchAClosedSeasonsCreateOnlyJobs",
			"TestTownsAbroad_AreLookedUpInASyncedSeason",
			"TestTownsAbroad_AClosedSeasonAsksNothing",
			"TestTownsAbroad_ADryRunAsksNothing",
			"TestTownsAbroad_AFailedLookupKeepsTheNames",
		},
	},
	{
		// captureStdout redirects the process's os.Stdout; captureLogs swaps
		// slog's default handler. Both are process-global, so a parallel test
		// would capture some other test's output instead of its own.
		pkg:    "lodging",
		reason: "captureStdout / captureLogs swap process-global output",
		tests: []string{
			"TestDismissingACabinConflictDoesNotAttemptAReplay",
			"TestGuardUnitYearSkipsAnAbsentCollection",
			"TestIgnoringAPartylessRowDoesNotAttemptAReplay",
			"TestMappingAPartylessRowStillAttemptsAReplay",
			"TestMultiRelationAnyMatchFilter",
			"TestReplayOnResolveFiresOnceNotOnItsOwnResave",
			"TestReplayRefusalDoesNotBlockTheTick",
			"TestSeedRegistryAbsentFileIsANoOp",
			"TestSeedRegistrySecondSeasonIsANoOpOnceOneSeasonHasRows",
			"TestTheSyncsHistoryCloseDoesNotReplay",
		},
	},
}

// serialTests flattens serialGroups to "<package>.<TestName>" -> reason.
func serialTests() map[string]string {
	flat := map[string]string{}
	for _, group := range serialGroups {
		for _, name := range group.tests {
			flat[group.pkg+"."+name] = group.reason
		}
	}
	return flat
}

// topLevelTest is one `func TestX(t *testing.T)` and whether its body calls
// t.Parallel() directly (a call inside a subtest closure does not count -- that
// is what the tree already had, and it parallelised nothing).
type topLevelTest struct {
	key      string
	file     string
	line     int
	parallel bool
}

func collectTopLevelTests(t *testing.T) []topLevelTest {
	t.Helper()

	var found []topLevelTest
	for _, pkg := range parallelGuardPackages {
		entries, err := os.ReadDir(pkg)
		if err != nil {
			t.Fatalf("read %s: %v", pkg, err)
		}
		for _, entry := range entries {
			if !strings.HasSuffix(entry.Name(), "_test.go") {
				continue
			}
			path := filepath.Join(pkg, entry.Name())
			fset := token.NewFileSet()
			parsed, err := parser.ParseFile(fset, path, nil, 0)
			if err != nil {
				t.Fatalf("parse %s: %v", path, err)
			}
			for _, decl := range parsed.Decls {
				fn, ok := decl.(*ast.FuncDecl)
				if !ok || fn.Recv != nil || !strings.HasPrefix(fn.Name.Name, "Test") {
					continue
				}
				if !takesTestingT(fn) {
					continue
				}
				found = append(found, topLevelTest{
					key:      pkg + "." + fn.Name.Name,
					file:     path,
					line:     fset.Position(fn.Pos()).Line,
					parallel: bodyCallsParallel(fn),
				})
			}
		}
	}
	return found
}

// takesTestingT keeps benchmarks, fuzz targets and helpers out of the census.
func takesTestingT(fn *ast.FuncDecl) bool {
	params := fn.Type.Params.List
	if len(params) != 1 {
		return false
	}
	star, ok := params[0].Type.(*ast.StarExpr)
	if !ok {
		return false
	}
	sel, ok := star.X.(*ast.SelectorExpr)
	if !ok {
		return false
	}
	pkg, ok := sel.X.(*ast.Ident)
	return ok && pkg.Name == "testing" && sel.Sel.Name == "T"
}

// bodyCallsParallel looks only at the function's own statement list, so a
// t.Parallel() inside a t.Run closure is correctly not counted.
func bodyCallsParallel(fn *ast.FuncDecl) bool {
	if fn.Body == nil {
		return false
	}
	for _, stmt := range fn.Body.List {
		expr, ok := stmt.(*ast.ExprStmt)
		if !ok {
			continue
		}
		call, ok := expr.X.(*ast.CallExpr)
		if !ok {
			continue
		}
		sel, ok := call.Fun.(*ast.SelectorExpr)
		if !ok || sel.Sel.Name != "Parallel" {
			continue
		}
		if recv, ok := sel.X.(*ast.Ident); ok && recv.Name == "t" {
			return true
		}
	}
	return false
}

func TestSyncAndLodgingTestsRunInParallel(t *testing.T) {
	t.Parallel()

	var missing []string
	for _, tc := range collectTopLevelTests(t) {
		if tc.parallel {
			continue
		}
		if _, exempt := serialTests()[tc.key]; exempt {
			continue
		}
		missing = append(missing, fmt.Sprintf("%s:%d: %s", tc.file, tc.line, tc.key))
	}
	sort.Strings(missing)

	if len(missing) > 0 {
		t.Errorf(
			"%d top-level test(s) in %s do not call t.Parallel().\n"+
				"Add t.Parallel() as the first statement, or -- if the test genuinely "+
				"cannot be parallel -- add it to serialTests with the reason:\n  %s",
			len(missing), strings.Join(parallelGuardPackages, "/"), strings.Join(missing, "\n  "),
		)
	}
}

// A stale exemption is worse than none: it reads as "this test cannot be
// parallel" long after whatever blocked it was fixed, and nothing ever
// rechecks it. So the list has to stay exactly as long as its reasons.
func TestSerialTestExemptionsAreAllStillNeeded(t *testing.T) {
	t.Parallel()

	byKey := map[string]topLevelTest{}
	for _, tc := range collectTopLevelTests(t) {
		byKey[tc.key] = tc
	}

	var stale []string
	for key, reason := range serialTests() {
		tc, exists := byKey[key]
		switch {
		case !exists:
			stale = append(stale, fmt.Sprintf("%s: no such test (renamed or deleted) -- reason was %q", key, reason))
		case tc.parallel:
			stale = append(stale, fmt.Sprintf("%s: now calls t.Parallel(), drop the exemption", key))
		case strings.TrimSpace(reason) == "":
			stale = append(stale, fmt.Sprintf("%s: exemption has no reason", key))
		}
	}
	sort.Strings(stale)

	if len(stale) > 0 {
		t.Errorf("%d stale entr(ies) in serialTests:\n  %s", len(stale), strings.Join(stale, "\n  "))
	}
}
