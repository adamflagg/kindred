/**
 * This file was @generated using pocketbase-typegen
 */

import type PocketBase from 'pocketbase'
import type { RecordService } from 'pocketbase'

export const Collections = {
  Authorigins: '_authOrigins',
  Externalauths: '_externalAuths',
  Mfas: '_mfas',
  Otps: '_otps',
  Superusers: '_superusers',
  AdminAuditLog: 'admin_audit_log',
  AidApplicationCorrections: 'aid_application_corrections',
  AidApplications: 'aid_applications',
  AidArrivalCurves: 'aid_arrival_curves',
  AidAttributionOverrides: 'aid_attribution_overrides',
  AidCancellations: 'aid_cancellations',
  AidChangeLog: 'aid_change_log',
  AidDecisions: 'aid_decisions',
  AidFlagDispositions: 'aid_flag_dispositions',
  AidFormResponses: 'aid_form_responses',
  AidFundTerms: 'aid_fund_terms',
  AidGoogleForms: 'aid_google_forms',
  AidGrantPlacements: 'aid_grant_placements',
  AidGrantors: 'aid_grantors',
  AidGrants: 'aid_grants',
  AidHoldEvents: 'aid_hold_events',
  AidHouseholdLinks: 'aid_household_links',
  AidIntakeGapReviews: 'aid_intake_gap_reviews',
  AidPayerShares: 'aid_payer_shares',
  AidPostings: 'aid_postings',
  AidRaisedHolds: 'aid_raised_holds',
  AidRegistrationAskHistory: 'aid_registration_ask_history',
  AidReportDefinitions: 'aid_report_definitions',
  AidReportedHistory: 'aid_reported_history',
  AidReportedRecipients: 'aid_reported_recipients',
  AidRequestAdditions: 'aid_request_additions',
  AidRequests: 'aid_requests',
  AidRules: 'aid_rules',
  AidScenarioOptions: 'aid_scenario_options',
  AidScenarioSnapshots: 'aid_scenario_snapshots',
  AidScenarioTrail: 'aid_scenario_trail',
  AidSessionCapacity: 'aid_session_capacity',
  AidSources: 'aid_sources',
  AttendeeStatusHistory: 'attendee_status_history',
  Attendees: 'attendees',
  BunkAssignments: 'bunk_assignments',
  BunkAssignmentsDraft: 'bunk_assignments_draft',
  BunkPlans: 'bunk_plans',
  BunkRequestSources: 'bunk_request_sources',
  BunkRequests: 'bunk_requests',
  Bunks: 'bunks',
  CampSessions: 'camp_sessions',
  CamperDietary: 'camper_dietary',
  CamperTransportation: 'camper_transportation',
  Config: 'config',
  ConfigSections: 'config_sections',
  CustomFieldDefs: 'custom_field_defs',
  DebugParseResults: 'debug_parse_results',
  DebugPipelineRuns: 'debug_pipeline_runs',
  DebugPipelineSummary: 'debug_pipeline_summary',
  DebugPipelineTraces: 'debug_pipeline_traces',
  Divisions: 'divisions',
  EnrollmentSnapshots: 'enrollment_snapshots',
  FamilyCampAdults: 'family_camp_adults',
  FamilyCampMedical: 'family_camp_medical',
  FamilyCampRegistrations: 'family_camp_registrations',
  FinancialAidApplications: 'financial_aid_applications',
  FinancialCategories: 'financial_categories',
  FinancialTransactions: 'financial_transactions',
  GeoOverrides: 'geo_overrides',
  HouseholdCustomValues: 'household_custom_values',
  HouseholdDemographics: 'household_demographics',
  Households: 'households',
  JotformAnswers: 'jotform_answers',
  JotformForms: 'jotform_forms',
  JotformSubmissions: 'jotform_submissions',
  LockedGroupMembers: 'locked_group_members',
  LockedGroups: 'locked_groups',
  LodgingAreas: 'lodging_areas',
  LodgingAssignmentHistory: 'lodging_assignment_history',
  LodgingAssignments: 'lodging_assignments',
  LodgingAssignmentsDraft: 'lodging_assignments_draft',
  LodgingAvailability: 'lodging_availability',
  LodgingFieldMappings: 'lodging_field_mappings',
  LodgingFriendGroupMembers: 'lodging_friend_group_members',
  LodgingFriendGroups: 'lodging_friend_groups',
  LodgingIngestIssues: 'lodging_ingest_issues',
  LodgingNameMeanings: 'lodging_name_meanings',
  LodgingSessionStatus: 'lodging_session_status',
  LodgingSlotMerges: 'lodging_slot_merges',
  LodgingUnitAliases: 'lodging_unit_aliases',
  LodgingUnits: 'lodging_units',
  LodgingValueHistory: 'lodging_value_history',
  LodgingWriteInPushes: 'lodging_write_in_pushes',
  LodgingWriteIns: 'lodging_write_ins',
  LodgingWriteInsDraft: 'lodging_write_ins_draft',
  NormalizedMappings: 'normalized_mappings',
  OriginalBunkRequests: 'original_bunk_requests',
  PaymentMethods: 'payment_methods',
  PermissionDescriptions: 'permission_descriptions',
  PersonCustomValues: 'person_custom_values',
  PersonTagDefs: 'person_tag_defs',
  Persons: 'persons',
  QuestRegistrations: 'quest_registrations',
  Roles: 'roles',
  SavedScenarios: 'saved_scenarios',
  SessionGroups: 'session_groups',
  SessionLineages: 'session_lineages',
  SheetsWorkbooks: 'sheets_workbooks',
  SolverRuns: 'solver_runs',
  Staff: 'staff',
  StaffApplications: 'staff_applications',
  StaffOrgCategories: 'staff_org_categories',
  StaffPositions: 'staff_positions',
  StaffProgramAreas: 'staff_program_areas',
  StaffSkills: 'staff_skills',
  StaffVehicleInfo: 'staff_vehicle_info',
  SubjectNotes: 'subject_notes',
  SyncRuns: 'sync_runs',
  UserRoles: 'user_roles',
  Users: 'users',
} as const
export type Collections = (typeof Collections)[keyof typeof Collections]

// Alias types for improved usability
export type IsoDateString = string
export type IsoAutoDateString = string & { readonly autodate: unique symbol }
export type RecordIdString = string
export type FileNameString = string & { readonly filename: unique symbol }
export type HTMLString = string

type ExpandType<T> = unknown extends T
  ? T extends unknown
    ? { expand?: unknown }
    : { expand: T }
  : { expand: T }

// System fields
export type BaseSystemFields<T = unknown> = {
  id: RecordIdString
  collectionId: string
  collectionName: Collections
} & ExpandType<T>

export type AuthSystemFields<T = unknown> = {
  email: string
  emailVisibility: boolean
  username: string
  verified: boolean
} & BaseSystemFields<T>

// Record types for each collection

export type AuthoriginsRecord = {
  collectionRef: string
  created: IsoAutoDateString
  fingerprint: string
  id: string
  recordRef: string
  updated: IsoAutoDateString
}

export type ExternalauthsRecord = {
  collectionRef: string
  created: IsoAutoDateString
  id: string
  provider: string
  providerId: string
  recordRef: string
  updated: IsoAutoDateString
}

export type MfasRecord = {
  collectionRef: string
  created: IsoAutoDateString
  id: string
  method: string
  recordRef: string
  updated: IsoAutoDateString
}

export type OtpsRecord = {
  collectionRef: string
  created: IsoAutoDateString
  id: string
  password: string
  recordRef: string
  sentTo?: string
  updated: IsoAutoDateString
}

export type SuperusersRecord = {
  created: IsoAutoDateString
  email: string
  emailVisibility?: boolean
  id: string
  password: string
  tokenKey: string
  updated: IsoAutoDateString
  verified?: boolean
}

export const AdminAuditLogTypeOptions = {
  access: 'access',
  roles: 'roles',
  view_as: 'view_as',
  settings: 'settings',
  pb_admin: 'pb_admin',
  sign_in: 'sign_in',
} as const
export type AdminAuditLogTypeOptions =
  (typeof AdminAuditLogTypeOptions)[keyof typeof AdminAuditLogTypeOptions]

export const AdminAuditLogActorKindOptions = {
  user: 'user',
  superuser: 'superuser',
  system: 'system',
} as const
export type AdminAuditLogActorKindOptions =
  (typeof AdminAuditLogActorKindOptions)[keyof typeof AdminAuditLogActorKindOptions]
export type AdminAuditLogRecord<Tafter = unknown, Tbefore = unknown, Tdetail = unknown> = {
  action: string
  actor_email?: string
  actor_id?: string
  actor_kind: AdminAuditLogActorKindOptions
  actor_name?: string
  after?: null | Tafter
  before?: null | Tbefore
  collection?: string
  created: IsoAutoDateString
  detail?: null | Tdetail
  fields?: string
  id: string
  ip?: string
  record_id?: string
  session_id?: string
  target_label?: string
  type: AdminAuditLogTypeOptions
}

export type AidApplicationCorrectionsRecord = {
  actor: string
  application: RecordIdString
  created: IsoAutoDateString
  field: string
  id: string
  new_value?: string
  original_value?: string
  reason?: string
  request?: RecordIdString
  year: number
}

export const AidApplicationsStatusOptions = {
  active: 'active',
  withdrawn: 'withdrawn',
} as const
export type AidApplicationsStatusOptions =
  (typeof AidApplicationsStatusOptions)[keyof typeof AidApplicationsStatusOptions]
export type AidApplicationsRecord<
  Tanswers = unknown,
  Tflags = unknown,
  Tmember_person_cm_ids = unknown,
> = {
  answers?: null | Tanswers
  created: IsoAutoDateString
  flags?: null | Tflags
  household_cm_id: number
  id: string
  member_person_cm_ids?: null | Tmember_person_cm_ids
  status: AidApplicationsStatusOptions
  updated: IsoAutoDateString
  year: number
}

export const AidArrivalCurvesSourceOptions = {
  workbook: 'workbook',
  received: 'received',
} as const
export type AidArrivalCurvesSourceOptions =
  (typeof AidArrivalCurvesSourceOptions)[keyof typeof AidArrivalCurvesSourceOptions]

export const AidArrivalCurvesAlignedOnOptions = {
  application_deadline: 'application_deadline',
  calendar: 'calendar',
} as const
export type AidArrivalCurvesAlignedOnOptions =
  (typeof AidArrivalCurvesAlignedOnOptions)[keyof typeof AidArrivalCurvesAlignedOnOptions]
export type AidArrivalCurvesRecord<Tpoints = unknown> = {
  actor: string
  aligned_on: AidArrivalCurvesAlignedOnOptions
  anchor: string
  counted: number
  created: IsoAutoDateString
  id: string
  points?: null | Tpoints
  source: AidArrivalCurvesSourceOptions
  updated: IsoAutoDateString
  year: number
}

export const AidAttributionOverridesProgramFamilyOptions = {
  summer: 'summer',
  quest: 'quest',
  teen: 'teen',
  bmitzvah: 'bmitzvah',
  family_camp: 'family_camp',
  adult_weekend: 'adult_weekend',
  family_school: 'family_school',
  other: 'other',
} as const
export type AidAttributionOverridesProgramFamilyOptions =
  (typeof AidAttributionOverridesProgramFamilyOptions)[keyof typeof AidAttributionOverridesProgramFamilyOptions]

export const AidAttributionOverridesSourceOptions = {
  sheet_2026_match: 'sheet_2026_match',
  staff: 'staff',
} as const
export type AidAttributionOverridesSourceOptions =
  (typeof AidAttributionOverridesSourceOptions)[keyof typeof AidAttributionOverridesSourceOptions]
export type AidAttributionOverridesRecord<Tsplit = unknown> = {
  actor?: string
  attributed_person_cm_id?: number
  attributed_session_cm_id?: number
  created: IsoAutoDateString
  id: string
  note?: string
  program_family?: AidAttributionOverridesProgramFamilyOptions
  source: AidAttributionOverridesSourceOptions
  source_key_override?: string
  split?: null | Tsplit
  transaction_cm_id: number
  updated: IsoAutoDateString
  year: number
}

export const AidCancellationsEventOptions = {
  cancel: 'cancel',
  reopen: 'reopen',
} as const
export type AidCancellationsEventOptions =
  (typeof AidCancellationsEventOptions)[keyof typeof AidCancellationsEventOptions]

export const AidCancellationsReasonOptions = {
  aid_not_enough: 'aid_not_enough',
  medical: 'medical',
  schedule: 'schedule',
  not_ready: 'not_ready',
  did_not_want_to_appeal: 'did_not_want_to_appeal',
  not_financially_related: 'not_financially_related',
  early_cancel: 'early_cancel',
  another_reason: 'another_reason',
  not_known: 'not_known',
} as const
export type AidCancellationsReasonOptions =
  (typeof AidCancellationsReasonOptions)[keyof typeof AidCancellationsReasonOptions]
export type AidCancellationsRecord = {
  actor: string
  created: IsoAutoDateString
  event: AidCancellationsEventOptions
  id: string
  in_kindred?: boolean
  note?: string
  reason?: AidCancellationsReasonOptions
  request: RecordIdString
  year: number
}

export type AidChangeLogRecord<Tafter = unknown, Tbefore = unknown> = {
  action: string
  actor: string
  after?: null | Tafter
  before?: null | Tbefore
  created: IsoAutoDateString
  entity: string
  entity_id: string
  id: string
  operation_id: string
  reason?: string
  year: number
}

export const AidDecisionsEventOptions = {
  ask: 'ask',
  award: 'award',
  approve: 'approve',
  refuse: 'refuse',
  post: 'post',
  unpost: 'unpost',
  accept: 'accept',
  unaccept: 'unaccept',
  match: 'match',
  match_post: 'match_post',
  match_unpost: 'match_unpost',
  lower: 'lower',
  unmark: 'unmark',
} as const
export type AidDecisionsEventOptions =
  (typeof AidDecisionsEventOptions)[keyof typeof AidDecisionsEventOptions]

export const AidDecisionsLockSourceOptions = {
  tick: 'tick',
  ledger: 'ledger',
  placement: 'placement',
  reproduced: 'reproduced',
  campminder_only: 'campminder_only',
  campminder_added: 'campminder_added',
} as const
export type AidDecisionsLockSourceOptions =
  (typeof AidDecisionsLockSourceOptions)[keyof typeof AidDecisionsLockSourceOptions]
export type AidDecisionsRecord<Tsnapshot = unknown> = {
  actor: string
  amount?: number
  created: IsoAutoDateString
  decision_type?: string
  effective_on?: IsoDateString
  event: AidDecisionsEventOptions
  id: string
  lock_source?: AidDecisionsLockSourceOptions
  needs_approval?: boolean
  note?: string
  request: RecordIdString
  round: number
  rules_version?: number
  snapshot?: null | Tsnapshot
  statement_of_need?: string
  year: number
}

export const AidFlagDispositionsDispositionOptions = {
  accepted_let_stand: 'accepted_let_stand',
  accepted_late_grant: 'accepted_late_grant',
  accepted_other: 'accepted_other',
} as const
export type AidFlagDispositionsDispositionOptions =
  (typeof AidFlagDispositionsDispositionOptions)[keyof typeof AidFlagDispositionsDispositionOptions]
export type AidFlagDispositionsRecord = {
  actor?: string
  created: IsoAutoDateString
  disposition: AidFlagDispositionsDispositionOptions
  flag: string
  id: string
  note: string
  transaction_cm_id: number
  updated: IsoAutoDateString
  year: number
}

export const AidFormResponsesFormStatusOptions = {
  live: 'live',
  deleted: 'deleted',
} as const
export type AidFormResponsesFormStatusOptions =
  (typeof AidFormResponsesFormStatusOptions)[keyof typeof AidFormResponsesFormStatusOptions]

export const AidFormResponsesProgramKeyOptions = {
  family_camp: 'family_camp',
  adult_weekend: 'adult_weekend',
} as const
export type AidFormResponsesProgramKeyOptions =
  (typeof AidFormResponsesProgramKeyOptions)[keyof typeof AidFormResponsesProgramKeyOptions]

export const AidFormResponsesMatchStatusOptions = {
  auto: 'auto',
  suggested: 'suggested',
  staff: 'staff',
  unmatched: 'unmatched',
  registered_elsewhere: 'registered_elsewhere',
  not_registered: 'not_registered',
  ignored: 'ignored',
  superseded: 'superseded',
} as const
export type AidFormResponsesMatchStatusOptions =
  (typeof AidFormResponsesMatchStatusOptions)[keyof typeof AidFormResponsesMatchStatusOptions]

export const AidFormResponsesIgnoredKindOptions = {
  test: 'test',
  duplicate: 'duplicate',
  not_asking: 'not_asking',
  other: 'other',
} as const
export type AidFormResponsesIgnoredKindOptions =
  (typeof AidFormResponsesIgnoredKindOptions)[keyof typeof AidFormResponsesIgnoredKindOptions]
export type AidFormResponsesRecord<
  Tmatch_candidates = unknown,
  Tparse_notes = unknown,
  Treported_income_fields = unknown,
> = {
  agreement_date?: string
  ask?: number
  birthdate_typed?: string
  county?: string
  created: IsoAutoDateString
  created_at_google?: string
  expected_gross_income?: number
  form_id: string
  form_status: AidFormResponsesFormStatusOptions
  gender_identity?: string
  gov_subsidies?: boolean
  household_cm_id?: number
  id: string
  ignored_at?: IsoDateString
  ignored_by?: string
  ignored_kind?: AidFormResponsesIgnoredKindOptions
  ignored_reason?: string
  income_confirmed?: number
  last_submitted_at?: string
  linked_at?: IsoDateString
  linked_by?: string
  match_candidates?: null | Tmatch_candidates
  match_status: AidFormResponsesMatchStatusOptions
  match_tier?: number
  name_typed?: string
  non_retirement_savings?: number
  num_children?: number
  parse_notes?: null | Tparse_notes
  person_cm_id?: number
  poc?: string
  program_choice?: string
  program_key?: AidFormResponsesProgramKeyOptions
  race_ethnicity?: string
  registered_session_cm_id?: number
  reported_income_fields?: null | Treported_income_fields
  respondent_email?: string
  response_id: string
  signature_typed?: string
  special_circumstances?: string
  student_debt?: number
  superseded_by?: string
  total_adjusted_income?: number
  total_gross_income?: number
  total_housing_expenses?: number
  total_medical_expenses?: number
  total_rent?: number
  unemployment?: boolean
  updated: IsoAutoDateString
  weekend_session_cm_id?: number
  year: number
}

export const AidFundTermsSideOptions = {
  camp: 'camp',
  outside: 'outside',
} as const
export type AidFundTermsSideOptions =
  (typeof AidFundTermsSideOptions)[keyof typeof AidFundTermsSideOptions]

export const AidFundTermsAidFormQuestionOptions = {
  one_happy_camper: 'one_happy_camper',
  synagogue: 'synagogue',
} as const
export type AidFundTermsAidFormQuestionOptions =
  (typeof AidFundTermsAidFormQuestionOptions)[keyof typeof AidFundTermsAidFormQuestionOptions]
export type AidFundTermsRecord<Tprogram_families = unknown> = {
  aid_form_question?: AidFundTermsAidFormQuestionOptions
  by_request?: boolean
  changed_at?: IsoDateString
  created: IsoAutoDateString
  fund_key: string
  id: string
  incentive?: boolean
  pays_after_camp_aid?: boolean
  program_families?: null | Tprogram_families
  side: AidFundTermsSideOptions
  updated: IsoAutoDateString
  year: number
}

export type AidGoogleFormsRecord<Tchoice_map = unknown, Tquestion_map = unknown> = {
  choice_map?: null | Tchoice_map
  created: IsoAutoDateString
  form_id: string
  id: string
  last_pull_status?: string
  last_pulled_at?: IsoDateString
  question_map?: null | Tquestion_map
  revision_id?: string
  updated: IsoAutoDateString
  year: number
}

export const AidGrantPlacementsEventOptions = {
  place: 'place',
  remove: 'remove',
} as const
export type AidGrantPlacementsEventOptions =
  (typeof AidGrantPlacementsEventOptions)[keyof typeof AidGrantPlacementsEventOptions]
export type AidGrantPlacementsRecord<Tplacement = unknown> = {
  actor: string
  created: IsoAutoDateString
  event: AidGrantPlacementsEventOptions
  grant: string
  household_cm_id?: number
  id: string
  placement?: null | Tplacement
  year: number
}

export type AidGrantorsRecord = {
  created: IsoAutoDateString
  id: string
  key: string
  name: string
  note?: string
  notes?: string
  retired_at?: IsoDateString
  updated: IsoAutoDateString
}

export const AidGrantsProgramFamilyOptions = {
  summer: 'summer',
  quest: 'quest',
  teen: 'teen',
  bmitzvah: 'bmitzvah',
  family_camp: 'family_camp',
  adult_weekend: 'adult_weekend',
  family_school: 'family_school',
  other: 'other',
} as const
export type AidGrantsProgramFamilyOptions =
  (typeof AidGrantsProgramFamilyOptions)[keyof typeof AidGrantsProgramFamilyOptions]

export const AidGrantsStatusOptions = {
  open: 'open',
  withdrawn: 'withdrawn',
} as const
export type AidGrantsStatusOptions =
  (typeof AidGrantsStatusOptions)[keyof typeof AidGrantsStatusOptions]
export type AidGrantsRecord = {
  actor?: string
  amount: number
  committed_on: IsoDateString
  created: IsoAutoDateString
  grantor_key: string
  household_cm_id: number
  id: string
  note?: string
  person_cm_id: number
  program_family?: AidGrantsProgramFamilyOptions
  session_cm_id?: number
  status: AidGrantsStatusOptions
  updated: IsoAutoDateString
  withdrawn_at?: IsoDateString
  year: number
}

export const AidHoldEventsEventOptions = {
  release: 'release',
  unrelease: 'unrelease',
  place: 'place',
  lift: 'lift',
} as const
export type AidHoldEventsEventOptions =
  (typeof AidHoldEventsEventOptions)[keyof typeof AidHoldEventsEventOptions]
export type AidHoldEventsRecord<Tfact = unknown> = {
  actor: string
  code: string
  created: IsoAutoDateString
  event: AidHoldEventsEventOptions
  fact?: null | Tfact
  id: string
  note: string
  request: RecordIdString
  year: number
}

export const AidHouseholdLinksSourceOptions = {
  auto: 'auto',
  staff: 'staff',
} as const
export type AidHouseholdLinksSourceOptions =
  (typeof AidHouseholdLinksSourceOptions)[keyof typeof AidHouseholdLinksSourceOptions]
export type AidHouseholdLinksRecord = {
  actor?: string
  created: IsoAutoDateString
  excluded?: boolean
  family_key: string
  household_cm_id: number
  id: string
  note?: string
  source: AidHouseholdLinksSourceOptions
  updated: IsoAutoDateString
  year: number
}

export type AidIntakeGapReviewsRecord = {
  actor: string
  created: IsoAutoDateString
  fingerprint: string
  household_cm_id: number
  id: string
  person_cm_id?: number
  session_cm_id: number
  updated: IsoAutoDateString
  year: number
}

export const AidPayerSharesSourceOptions = {
  intake_default: 'intake_default',
  staff: 'staff',
} as const
export type AidPayerSharesSourceOptions =
  (typeof AidPayerSharesSourceOptions)[keyof typeof AidPayerSharesSourceOptions]
export type AidPayerSharesRecord = {
  actor: string
  created: IsoAutoDateString
  household_cm_id: number
  id: string
  note?: string
  request: RecordIdString
  share_pct: number
  source: AidPayerSharesSourceOptions
  updated: IsoAutoDateString
  year: number
}

export const AidPostingsProgramFamilyOptions = {
  summer: 'summer',
  quest: 'quest',
  teen: 'teen',
  bmitzvah: 'bmitzvah',
  family_camp: 'family_camp',
  adult_weekend: 'adult_weekend',
  family_school: 'family_school',
  other: 'other',
} as const
export type AidPostingsProgramFamilyOptions =
  (typeof AidPostingsProgramFamilyOptions)[keyof typeof AidPostingsProgramFamilyOptions]

export const AidPostingsAttributionLevelOptions = {
  override: 'override',
  decision: 'decision',
  session: 'session',
  person: 'person',
  program_family: 'program_family',
  ambiguous: 'ambiguous',
  none: 'none',
} as const
export type AidPostingsAttributionLevelOptions =
  (typeof AidPostingsAttributionLevelOptions)[keyof typeof AidPostingsAttributionLevelOptions]

export const AidPostingsAttributionMethodOptions = {
  override_sheet_2026_match: 'override_sheet_2026_match',
  override_staff: 'override_staff',
  decision: 'decision',
  posted_person_single_enrollment: 'posted_person_single_enrollment',
  household_single_camper: 'household_single_camper',
  single_person_multi_enrollment: 'single_person_multi_enrollment',
  source_implied: 'source_implied',
  fa_application_program: 'fa_application_program',
  household_single_family: 'household_single_family',
  no_enrollment: 'no_enrollment',
  ambiguous: 'ambiguous',
  household_single_session: 'household_single_session',
} as const
export type AidPostingsAttributionMethodOptions =
  (typeof AidPostingsAttributionMethodOptions)[keyof typeof AidPostingsAttributionMethodOptions]
export type AidPostingsRecord<Tcandidate_program_families = unknown, Tflags = unknown> = {
  amount?: number
  attributed_person_cm_id?: number
  attributed_session_cm_id?: number
  attribution_level: AidPostingsAttributionLevelOptions
  attribution_method: AidPostingsAttributionMethodOptions
  candidate_program_families?: null | Tcandidate_program_families
  created: IsoAutoDateString
  effective_date?: IsoDateString
  effective_source_key: string
  financial_category_cm_id?: number
  flags?: null | Tflags
  household_cm_id?: number
  id: string
  is_reversed?: boolean
  person_cm_id?: number
  post_date?: IsoDateString
  program_family?: AidPostingsProgramFamilyOptions
  request_id?: string
  reversal_date?: IsoDateString
  source_key: string
  transaction_cm_id: number
  transaction_note?: string
  updated: IsoAutoDateString
  year: number
}

export type AidRaisedHoldsRecord = {
  actor: string
  after_round?: number
  code: string
  created: IsoAutoDateString
  id: string
  request: RecordIdString
  year: number
}

export type AidRegistrationAskHistoryRecord = {
  amount?: number
  created: IsoAutoDateString
  field_cm_id: number
  id: string
  is_genesis?: boolean
  new_value?: string
  observed_at?: IsoDateString
  observed_by?: string
  old_value?: string
  person_cm_id: number
  source_changed_at?: string
  year: number
}

export type AidReportDefinitionsRecord<Tcolumns = unknown> = {
  columns?: null | Tcolumns
  created: IsoAutoDateString
  id: string
  report: string
  updated: IsoAutoDateString
}

export const AidReportedHistoryViewOptions = {
  finance: 'finance',
  development: 'development',
} as const
export type AidReportedHistoryViewOptions =
  (typeof AidReportedHistoryViewOptions)[keyof typeof AidReportedHistoryViewOptions]

export const AidReportedHistoryAtOptions = {
  pull: 'pull',
  season_end: 'season_end',
} as const
export type AidReportedHistoryAtOptions =
  (typeof AidReportedHistoryAtOptions)[keyof typeof AidReportedHistoryAtOptions]
export type AidReportedHistoryRecord = {
  as_of: IsoDateString
  at: AidReportedHistoryAtOptions
  created: IsoAutoDateString
  id: string
  metric: string
  note?: string
  phase?: number
  pool?: string
  source?: string
  tier?: number
  updated: IsoAutoDateString
  value?: number
  view: AidReportedHistoryViewOptions
  year: number
}

export const AidReportedRecipientsProgramOptions = {
  summer: 'summer',
  family_camp: 'family_camp',
  bmitzvah: 'bmitzvah',
  weekend: 'weekend',
  other: 'other',
} as const
export type AidReportedRecipientsProgramOptions =
  (typeof AidReportedRecipientsProgramOptions)[keyof typeof AidReportedRecipientsProgramOptions]

export const AidReportedRecipientsSourceOptions = {
  camp: 'camp',
  outside: 'outside',
} as const
export type AidReportedRecipientsSourceOptions =
  (typeof AidReportedRecipientsSourceOptions)[keyof typeof AidReportedRecipientsSourceOptions]

export const AidReportedRecipientsMatchOptions = {
  personal_id: 'personal_id',
  household_birthdate: 'household_birthdate',
  name_birthdate: 'name_birthdate',
  name_only: 'name_only',
} as const
export type AidReportedRecipientsMatchOptions =
  (typeof AidReportedRecipientsMatchOptions)[keyof typeof AidReportedRecipientsMatchOptions]
export type AidReportedRecipientsRecord = {
  amount: number
  created: IsoAutoDateString
  funder?: string
  household_cm_id: number
  id: string
  match: AidReportedRecipientsMatchOptions
  person_cm_id: number
  program: AidReportedRecipientsProgramOptions
  sheet_row: number
  sheet_tab: string
  source: AidReportedRecipientsSourceOptions
  updated: IsoAutoDateString
  year: number
}

export const AidRequestAdditionsProgramKeyOptions = {
  summer: 'summer',
  family_camp: 'family_camp',
  bmitzvah: 'bmitzvah',
  adult_weekend: 'adult_weekend',
} as const
export type AidRequestAdditionsProgramKeyOptions =
  (typeof AidRequestAdditionsProgramKeyOptions)[keyof typeof AidRequestAdditionsProgramKeyOptions]

export const AidRequestAdditionsSourceOptions = {
  staff: 'staff',
  registration_ask: 'registration_ask',
  campminder_match: 'campminder_match',
} as const
export type AidRequestAdditionsSourceOptions =
  (typeof AidRequestAdditionsSourceOptions)[keyof typeof AidRequestAdditionsSourceOptions]
export type AidRequestAdditionsRecord = {
  actor: string
  ask: number
  created: IsoAutoDateString
  household_cm_id: number
  id: string
  person_cm_id?: number
  program_key: AidRequestAdditionsProgramKeyOptions
  reason: string
  retire_reason?: string
  retired_at?: IsoDateString
  retired_by?: string
  reviewed_at?: IsoDateString
  reviewed_by?: string
  session_cm_id: number
  source: AidRequestAdditionsSourceOptions
  updated: IsoAutoDateString
  year: number
}

export const AidRequestsProgramKeyOptions = {
  summer: 'summer',
  family_camp: 'family_camp',
  bmitzvah: 'bmitzvah',
  adult_weekend: 'adult_weekend',
} as const
export type AidRequestsProgramKeyOptions =
  (typeof AidRequestsProgramKeyOptions)[keyof typeof AidRequestsProgramKeyOptions]

export const AidRequestsSessionResolutionOptions = {
  enrollment: 'enrollment',
  enrollment_text: 'enrollment_text',
  staff: 'staff',
  unmatched: 'unmatched',
} as const
export type AidRequestsSessionResolutionOptions =
  (typeof AidRequestsSessionResolutionOptions)[keyof typeof AidRequestsSessionResolutionOptions]

export const AidRequestsHeadcountSourceOptions = {
  declared: 'declared',
  billed: 'billed',
  override: 'override',
} as const
export type AidRequestsHeadcountSourceOptions =
  (typeof AidRequestsHeadcountSourceOptions)[keyof typeof AidRequestsHeadcountSourceOptions]

export const AidRequestsStatusOptions = {
  active: 'active',
  unmatched_session: 'unmatched_session',
  duplicate_pending: 'duplicate_pending',
  duplicate: 'duplicate',
  withdrawn: 'withdrawn',
} as const
export type AidRequestsStatusOptions =
  (typeof AidRequestsStatusOptions)[keyof typeof AidRequestsStatusOptions]

export const AidRequestsAnswersSourceOptions = {
  google_form: 'google_form',
} as const
export type AidRequestsAnswersSourceOptions =
  (typeof AidRequestsAnswersSourceOptions)[keyof typeof AidRequestsAnswersSourceOptions]
export type AidRequestsRecord<Tanswers = unknown, Tequity = unknown, Tflags = unknown> = {
  answers?: null | Tanswers
  answers_source?: AidRequestsAnswersSourceOptions
  application: RecordIdString
  ask?: number
  created: IsoAutoDateString
  duplicate_of?: string
  equity?: null | Tequity
  flags?: null | Tflags
  form_change_reviewed?: string
  form_change_reviewed_at?: IsoDateString
  form_change_reviewed_by?: string
  form_response_id?: string
  form_submitted_at?: string
  headcount_infant?: number
  headcount_non_infant?: number
  headcount_source?: AidRequestsHeadcountSourceOptions
  household_cm_id: number
  id: string
  person_cm_id?: number
  program_key: AidRequestsProgramKeyOptions
  program_option_key?: string
  program_option_text?: string
  session_cm_id?: number
  session_resolution: AidRequestsSessionResolutionOptions
  status: AidRequestsStatusOptions
  updated: IsoAutoDateString
  year: number
}

export type AidRulesRecord<Tdocument = unknown, Tsection_status = unknown> = {
  created: IsoAutoDateString
  discarded?: boolean
  document?: null | Tdocument
  id: string
  parent_version?: number
  parent_year?: number
  revision?: number
  section_status?: null | Tsection_status
  updated: IsoAutoDateString
  version: number
  year: number
}

export type AidScenarioOptionsRecord<
  Tdocument = unknown,
  Tresults = unknown,
  Tround1_by_request = unknown,
> = {
  actor: string
  code: string
  created: IsoAutoDateString
  document?: null | Tdocument
  from_code?: string
  id: string
  name?: string
  origin_version: number
  results?: null | Tresults
  round1_by_request?: null | Tround1_by_request
  snapshot: RecordIdString
  starting_point?: string
  year: number
}

export type AidScenarioSnapshotsRecord<Tinputs = unknown> = {
  actor: string
  awaiting_rules?: number
  created: IsoAutoDateString
  id: string
  inputs?: null | Tinputs
  requests?: number
  year: number
}

export type AidScenarioTrailRecord<Tdocument = unknown, Tresults = unknown> = {
  actor: string
  built_on_version?: number
  change: string
  created: IsoAutoDateString
  document?: null | Tdocument
  from_code: string
  id: string
  kept_code?: string
  results?: null | Tresults
  snapshot: RecordIdString
  updated: IsoAutoDateString
  year: number
}

export type AidSessionCapacityRecord = {
  actor: string
  capacity?: number
  created: IsoAutoDateString
  id: string
  note?: string
  session_cm_id: number
  updated: IsoAutoDateString
  year: number
}

export type AidSourcesRecord = {
  created: IsoAutoDateString
  decided_at?: IsoDateString
  description?: string
  description_key: string
  id: string
  note?: string
  payer?: string
  source_name?: string
  updated: IsoAutoDateString
}

export const AttendeeStatusHistoryOldStatusOptions = {
  none: 'none',
  enrolled: 'enrolled',
  applied: 'applied',
  waitlisted: 'waitlisted',
  left_early: 'left_early',
  cancelled: 'cancelled',
  dismissed: 'dismissed',
  inquiry: 'inquiry',
  withdrawn: 'withdrawn',
  incomplete: 'incomplete',
  unknown: 'unknown',
} as const
export type AttendeeStatusHistoryOldStatusOptions =
  (typeof AttendeeStatusHistoryOldStatusOptions)[keyof typeof AttendeeStatusHistoryOldStatusOptions]

export const AttendeeStatusHistoryNewStatusOptions = {
  none: 'none',
  enrolled: 'enrolled',
  applied: 'applied',
  waitlisted: 'waitlisted',
  left_early: 'left_early',
  cancelled: 'cancelled',
  dismissed: 'dismissed',
  inquiry: 'inquiry',
  withdrawn: 'withdrawn',
  incomplete: 'incomplete',
  unknown: 'unknown',
} as const
export type AttendeeStatusHistoryNewStatusOptions =
  (typeof AttendeeStatusHistoryNewStatusOptions)[keyof typeof AttendeeStatusHistoryNewStatusOptions]
export type AttendeeStatusHistoryRecord = {
  detected_at: IsoDateString
  id: string
  new_status: AttendeeStatusHistoryNewStatusOptions
  old_status: AttendeeStatusHistoryOldStatusOptions
  person?: RecordIdString
  person_id: number
  session: RecordIdString
  year: number
}

export const AttendeesStatusOptions = {
  none: 'none',
  enrolled: 'enrolled',
  applied: 'applied',
  waitlisted: 'waitlisted',
  left_early: 'left_early',
  cancelled: 'cancelled',
  dismissed: 'dismissed',
  inquiry: 'inquiry',
  withdrawn: 'withdrawn',
  incomplete: 'incomplete',
  unknown: 'unknown',
} as const
export type AttendeesStatusOptions =
  (typeof AttendeesStatusOptions)[keyof typeof AttendeesStatusOptions]
export type AttendeesRecord = {
  created: IsoAutoDateString
  effective_date?: IsoDateString
  enrollment_date?: IsoDateString
  id: string
  last_updated_utc?: IsoDateString
  person?: RecordIdString
  person_id: number
  retired_at?: IsoDateString
  session: RecordIdString
  status?: AttendeesStatusOptions
  status_id?: number
  updated: IsoAutoDateString
  year: number
}

export type BunkAssignmentsRecord = {
  bunk: RecordIdString
  bunk_plan?: RecordIdString
  cm_id?: number
  created: IsoAutoDateString
  id: string
  person: RecordIdString
  session: RecordIdString
  updated: IsoAutoDateString
  year: number
}

export type BunkAssignmentsDraftRecord = {
  assignment_locked?: boolean
  bunk?: RecordIdString
  bunk_plan?: RecordIdString
  created: IsoAutoDateString
  id: string
  person?: RecordIdString
  scenario?: RecordIdString
  session?: RecordIdString
  updated: IsoAutoDateString
  year: number
}

export type BunkPlansRecord = {
  bunk: RecordIdString
  cm_id: number
  code?: string
  created: IsoAutoDateString
  id: string
  is_active?: boolean
  name: string
  session: RecordIdString
  updated: IsoAutoDateString
  year: number
}

export type BunkRequestSourcesRecord = {
  bunk_request: RecordIdString
  created: IsoAutoDateString
  id: string
  is_primary?: boolean
  original_request: RecordIdString
  parse_notes?: string
  source_field?: string
}

export const BunkRequestsRequestTypeOptions = {
  bunk_with: 'bunk_with',
  not_bunk_with: 'not_bunk_with',
  age_preference: 'age_preference',
} as const
export type BunkRequestsRequestTypeOptions =
  (typeof BunkRequestsRequestTypeOptions)[keyof typeof BunkRequestsRequestTypeOptions]

export const BunkRequestsStatusOptions = {
  resolved: 'resolved',
  pending: 'pending',
  declined: 'declined',
} as const
export type BunkRequestsStatusOptions =
  (typeof BunkRequestsStatusOptions)[keyof typeof BunkRequestsStatusOptions]
export type BunkRequestsRecord<
  Tai_p1_reasoning = unknown,
  Tai_p3_reasoning = unknown,
  Tconfidence_explanation = unknown,
  Tkeywords_found = unknown,
  Tmetadata = unknown,
  Tsource_fields = unknown,
> = {
  age_preference_target?: string
  ai_p1_reasoning?: null | Tai_p1_reasoning
  ai_p3_reasoning?: null | Tai_p3_reasoning
  ai_parsed?: boolean
  can_be_dropped?: boolean
  confidence_explanation?: null | Tconfidence_explanation
  confidence_level?: string
  confidence_score?: number
  conflict_group_id?: string
  created: IsoAutoDateString
  csv_position?: number
  disposition_reason?: string
  id: string
  is_active?: boolean
  is_first_requested?: boolean
  is_reciprocal?: boolean
  keywords_found?: null | Tkeywords_found
  manual_review_reason?: string
  merged_into?: RecordIdString
  metadata?: null | Tmetadata
  original_text?: string
  parse_notes?: string
  priority_keyword_detected?: boolean
  request_type: BunkRequestsRequestTypeOptions
  requested_person_name?: string
  requestee_id?: number
  requester_id: number
  requires_family_decision?: boolean
  requires_manual_review?: boolean
  resolution_method?: string
  resolution_notes?: string
  session_id: number
  source_detail?: string
  source_field: string
  source_fields?: null | Tsource_fields
  source_fragment?: string
  staff_touched?: boolean
  status: BunkRequestsStatusOptions
  updated: IsoAutoDateString
  was_dropped_for_spread?: boolean
  year: number
}

export type BunksRecord = {
  area_id?: number
  cm_id: number
  created: IsoAutoDateString
  gender?: string
  id: string
  is_active?: boolean
  name: string
  sort_order?: number
  updated: IsoAutoDateString
  year: number
}

export const CampSessionsSessionTypeOptions = {
  main: 'main',
  embedded: 'embedded',
  ag: 'ag',
  family: 'family',
  family_adult: 'family_adult',
  quest: 'quest',
  scit: 'scit',
  bmitzvah: 'bmitzvah',
  tli: 'tli',
  adult: 'adult',
  school: 'school',
  hebrew: 'hebrew',
  teen: 'teen',
  other: 'other',
} as const
export type CampSessionsSessionTypeOptions =
  (typeof CampSessionsSessionTypeOptions)[keyof typeof CampSessionsSessionTypeOptions]
export type CampSessionsRecord = {
  cm_id: number
  created: IsoAutoDateString
  description?: string
  end_date: IsoDateString
  end_grade_id?: number
  family_rate_infant?: number
  family_rate_standard?: number
  gender_id?: number
  id: string
  is_active?: boolean
  is_day?: boolean
  is_for_adults?: boolean
  is_for_children?: boolean
  is_residential?: boolean
  name: string
  parent_id?: number
  price?: number
  retired_at?: IsoDateString
  session_group?: RecordIdString
  session_type: CampSessionsSessionTypeOptions
  sort_order?: number
  start_date: IsoDateString
  start_grade_id?: number
  updated: IsoAutoDateString
  year: number
}

export type CamperDietaryRecord = {
  additional_medical?: string
  allergy_info?: string
  created: IsoAutoDateString
  dietary_explanation?: string
  has_allergies?: boolean
  has_dietary_needs?: boolean
  id: string
  person_id: number
  updated: IsoAutoDateString
  year: number
}

export type CamperTransportationRecord = {
  alt_pickup_1_name?: string
  alt_pickup_1_phone?: string
  alt_pickup_1_relationship?: string
  alt_pickup_2_name?: string
  alt_pickup_2_phone?: string
  attendee: RecordIdString
  created: IsoAutoDateString
  dropoff_name?: string
  dropoff_phone?: string
  dropoff_relationship?: string
  from_camp_method?: string
  id: string
  person_id: number
  pickup_name?: string
  pickup_phone?: string
  pickup_relationship?: string
  session_id: number
  to_camp_method?: string
  updated: IsoAutoDateString
  used_legacy_fields?: boolean
  year: number
}

export type ConfigRecord<Tmetadata = unknown, Tvalue = unknown> = {
  category: string
  config_key: string
  created: IsoAutoDateString
  description?: string
  id: string
  metadata?: null | Tmetadata
  subcategory?: string
  updated: IsoAutoDateString
  value: null | Tvalue
}

export type ConfigSectionsRecord = {
  created: IsoAutoDateString
  description?: string
  display_order: number
  expanded_by_default?: boolean
  id: string
  section_key: string
  title: string
  updated: IsoAutoDateString
}

export const CustomFieldDefsDataTypeOptions = {
  None: 'None',
  String: 'String',
  Integer: 'Integer',
  Decimal: 'Decimal',
  Date: 'Date',
  Time: 'Time',
  DateTime: 'DateTime',
  Boolean: 'Boolean',
} as const
export type CustomFieldDefsDataTypeOptions =
  (typeof CustomFieldDefsDataTypeOptions)[keyof typeof CustomFieldDefsDataTypeOptions]

export const CustomFieldDefsPartitionOptions = {
  None: 'None',
  Family: 'Family',
  Alumnus: 'Alumnus',
  Staff: 'Staff',
  Camper: 'Camper',
  Parent: 'Parent',
  Adult: 'Adult',
} as const
export type CustomFieldDefsPartitionOptions =
  (typeof CustomFieldDefsPartitionOptions)[keyof typeof CustomFieldDefsPartitionOptions]
export type CustomFieldDefsRecord = {
  cm_id: number
  created: IsoAutoDateString
  data_type?: CustomFieldDefsDataTypeOptions
  id: string
  is_active?: boolean
  is_array?: boolean
  is_seasonal?: boolean
  name: string
  partition?: CustomFieldDefsPartitionOptions[]
  previous_name?: string
  renamed_at?: IsoDateString
  updated: IsoAutoDateString
}

export type DebugParseResultsRecord<Tai_raw_response = unknown, Tparsed_intents = unknown> = {
  ai_raw_response?: null | Tai_raw_response
  created: IsoAutoDateString
  error_message?: string
  id: string
  is_valid?: boolean
  original_request: RecordIdString
  parsed_intents?: null | Tparsed_intents
  processing_time_ms?: number
  prompt_version?: string
  session?: RecordIdString
  token_count?: number
  updated: IsoAutoDateString
}

export const DebugPipelineRunsTriggerOptions = {
  upload: 'upload',
  scheduled: 'scheduled',
  manual: 'manual',
} as const
export type DebugPipelineRunsTriggerOptions =
  (typeof DebugPipelineRunsTriggerOptions)[keyof typeof DebugPipelineRunsTriggerOptions]
export type DebugPipelineRunsRecord<
  Tsession_breakdown = unknown,
  Tsource_fields = unknown,
  Tstatus_breakdown = unknown,
> = {
  created: IsoAutoDateString
  force?: boolean
  id: string
  limit_param?: number
  pinned?: boolean
  run_id: string
  session?: string
  session_breakdown?: null | Tsession_breakdown
  source_fields?: null | Tsource_fields
  status_breakdown?: null | Tstatus_breakdown
  trace_count?: number
  trigger?: DebugPipelineRunsTriggerOptions
  updated: IsoAutoDateString
  year: number
}

export type DebugPipelineSummaryRecord = {
  ai_reasoning_summary?: string
  answer_changed?: boolean
  bunk_request?: RecordIdString
  created: IsoAutoDateString
  disposition_reason?: string
  final_confidence?: number
  final_status?: string
  id: string
  is_reciprocal?: boolean
  original_request?: RecordIdString
  phase3_triggered?: boolean
  pre_p1_action?: string
  request_type?: string
  requester_cm_id?: number
  requester_name?: string
  resolution_method?: string
  run_id: string
  session_cm_id?: number
  source_field?: string
  target_name?: string
  trace: RecordIdString
  updated: IsoAutoDateString
  year: number
}

export type DebugPipelineTracesRecord<Ttrace_data = unknown> = {
  created: IsoAutoDateString
  id: string
  original_request?: RecordIdString
  pinned?: boolean
  requester_cm_id?: number
  run_id: string
  session_cm_id?: number
  source_field?: string
  trace_data?: null | Ttrace_data
  updated: IsoAutoDateString
  year: number
}

export type DivisionsRecord = {
  assign_on_enrollment?: boolean
  capacity?: number
  cm_id: number
  created: IsoAutoDateString
  description?: string
  end_grade_id?: number
  gender_id?: number
  id: string
  name: string
  parent_division?: RecordIdString
  staff_only?: boolean
  start_grade_id?: number
  updated: IsoAutoDateString
}

export type EnrollmentSnapshotsRecord = {
  cancelled_count?: number
  cancelled_female_count?: number
  cancelled_male_count?: number
  enrolled_count?: number
  enrolled_female_count?: number
  enrolled_male_count?: number
  id: string
  session?: RecordIdString
  session_cm_id: number
  snapshot_datetime: IsoDateString
  waitlisted_count?: number
  waitlisted_female_count?: number
  waitlisted_male_count?: number
  year: number
}

export type FamilyCampAdultsRecord<Tattribute_conflicts = unknown> = {
  adult_number: number
  attribute_conflicts?: null | Tattribute_conflicts
  created: IsoAutoDateString
  date_of_birth?: string
  email?: string
  first_name?: string
  gender?: string
  household: RecordIdString
  id: string
  last_name?: string
  name?: string
  pronouns?: string
  relationship_to_camper?: string
  updated: IsoAutoDateString
  year: number
}

export const FamilyCampMedicalAllergyGateOptions = {
  yes: 'yes',
  no: 'no',
} as const
export type FamilyCampMedicalAllergyGateOptions =
  (typeof FamilyCampMedicalAllergyGateOptions)[keyof typeof FamilyCampMedicalAllergyGateOptions]

export const FamilyCampMedicalDietaryGateOptions = {
  yes: 'yes',
  no: 'no',
} as const
export type FamilyCampMedicalDietaryGateOptions =
  (typeof FamilyCampMedicalDietaryGateOptions)[keyof typeof FamilyCampMedicalDietaryGateOptions]

export const FamilyCampMedicalSpecialNeedsGateOptions = {
  yes: 'yes',
  no: 'no',
} as const
export type FamilyCampMedicalSpecialNeedsGateOptions =
  (typeof FamilyCampMedicalSpecialNeedsGateOptions)[keyof typeof FamilyCampMedicalSpecialNeedsGateOptions]

export const FamilyCampMedicalPhysicianGateOptions = {
  yes: 'yes',
  no: 'no',
} as const
export type FamilyCampMedicalPhysicianGateOptions =
  (typeof FamilyCampMedicalPhysicianGateOptions)[keyof typeof FamilyCampMedicalPhysicianGateOptions]

export const FamilyCampMedicalCpapGateOptions = {
  yes: 'yes',
  no: 'no',
} as const
export type FamilyCampMedicalCpapGateOptions =
  (typeof FamilyCampMedicalCpapGateOptions)[keyof typeof FamilyCampMedicalCpapGateOptions]
export type FamilyCampMedicalRecord = {
  accommodation_explain?: string
  additional_info?: string
  allergy_gate?: FamilyCampMedicalAllergyGateOptions
  allergy_info?: string
  bathroom_explain?: string
  cpap_gate?: FamilyCampMedicalCpapGateOptions
  cpap_info?: string
  created: IsoAutoDateString
  dietary_gate?: FamilyCampMedicalDietaryGateOptions
  dietary_info?: string
  household: RecordIdString
  id: string
  physician_gate?: FamilyCampMedicalPhysicianGateOptions
  physician_info?: string
  special_needs_gate?: FamilyCampMedicalSpecialNeedsGateOptions
  special_needs_info?: string
  updated: IsoAutoDateString
  year: number
}

export const FamilyCampRegistrationsShareCabinGateOptions = {
  no_share: 'no_share',
  maybe_mutual: 'maybe_mutual',
  yes_share: 'yes_share',
} as const
export type FamilyCampRegistrationsShareCabinGateOptions =
  (typeof FamilyCampRegistrationsShareCabinGateOptions)[keyof typeof FamilyCampRegistrationsShareCabinGateOptions]

export const FamilyCampRegistrationsShareEligibilityOptions = {
  open: 'open',
  named: 'named',
  declined: 'declined',
  unknown: 'unknown',
} as const
export type FamilyCampRegistrationsShareEligibilityOptions =
  (typeof FamilyCampRegistrationsShareEligibilityOptions)[keyof typeof FamilyCampRegistrationsShareEligibilityOptions]

export const FamilyCampRegistrationsShareEligibilitySourceOptions = {
  form: 'form',
  registration: 'registration',
  none: 'none',
} as const
export type FamilyCampRegistrationsShareEligibilitySourceOptions =
  (typeof FamilyCampRegistrationsShareEligibilitySourceOptions)[keyof typeof FamilyCampRegistrationsShareEligibilitySourceOptions]
export type FamilyCampRegistrationsRecord = {
  accommodation_is_mandatory?: boolean
  additional_adults?: string
  arrival_eta?: string
  cabin_assignment?: string
  created: IsoAutoDateString
  goals?: string
  has_infant?: boolean
  household: RecordIdString
  id: string
  needs_accommodation?: boolean
  needs_fridge?: boolean
  needs_power?: boolean
  needs_private_bathroom?: boolean
  needs_step_free?: boolean
  notes?: string
  request_last_updated?: IsoDateString
  request_source_field?: string
  request_text?: string
  share_cabin_gate?: FamilyCampRegistrationsShareCabinGateOptions
  share_cabin_preference?: string
  share_eligibility?: FamilyCampRegistrationsShareEligibilityOptions
  share_eligibility_source?: FamilyCampRegistrationsShareEligibilitySourceOptions
  shared_cabin_modes_raw?: string
  special_occasions?: string
  updated: IsoAutoDateString
  wants_near?: boolean
  wants_similar_ages?: boolean
  wants_with_named?: boolean
  year: number
}

export type FinancialAidApplicationsRecord<
  Tcarryover_last_updated = unknown,
  Treported_income_fields = unknown,
> = {
  adult_weekend_interest_expressed?: boolean
  adult_weekend_registration_request_amount?: number
  affiliated_jcc?: boolean
  amount_confirmed?: boolean
  applicant_signature?: string
  camper_interest_expressed?: boolean
  camper_name?: string
  camper_registration_request_amount?: number
  carryover_last_updated?: null | Tcarryover_last_updated
  child_affiliated_synagogue?: string
  children_jewish_day_school?: string
  contact_address?: string
  contact_city?: string
  contact_country?: string
  contact_email?: string
  contact_first_name?: string
  contact_jewish?: string
  contact_last_name?: string
  contact_marital_status?: string
  contact_phone?: string
  contact_state?: string
  contact_zip?: string
  covid_childcare?: boolean
  covid_childcare_amount?: number
  covid_expenses?: string
  covid_expenses_additional?: string
  covid_expenses_amount?: number
  created: IsoAutoDateString
  deposit_paid_adult?: number
  donation_other?: string
  donation_preference?: string
  expected_gross_income?: number
  fc_amount_requested?: number
  fc_program?: string
  financial_support?: string
  fire?: string
  fire_affected?: boolean
  fire_detail?: string
  gov_subsidies?: boolean
  gov_subsidies_detail?: string
  household?: RecordIdString
  id: string
  income_confirmed?: number
  interest_expressed?: boolean
  is_applicant?: boolean
  non_retirement_savings?: number
  num_children?: number
  num_programs?: number
  num_sessions?: number
  one_happy_camper?: string
  other_financial_support?: string
  other_support_amount?: number
  other_support_expectations?: string
  owns_home?: boolean
  parent_2_jewish?: string
  parent_2_marital_status?: string
  parent_2_name?: string
  person: RecordIdString
  person_id: number
  registration_request_amount?: number
  reported_income_fields?: null | Treported_income_fields
  retirement_accounts?: number
  russian_speaking?: boolean
  single_parent?: boolean
  special_circumstances?: string
  still_unemployed?: boolean
  student_debt?: number
  summer_amount_requested?: number
  summer_program?: string
  synagogue_grant?: string
  tbm_amount_requested?: number
  tbm_program?: string
  total_adjusted_income?: number
  total_edu_expenses?: number
  total_exemptions?: number
  total_gross_income?: number
  total_housing_expenses?: number
  total_medical_expenses?: number
  total_rent?: number
  unemployment?: boolean
  updated: IsoAutoDateString
  year: number
}

export type FinancialCategoriesRecord = {
  cm_id: number
  created: IsoAutoDateString
  id: string
  is_archived?: boolean
  name?: string
  updated: IsoAutoDateString
}

export type FinancialTransactionsRecord = {
  amount?: number
  cm_id: number
  created: IsoAutoDateString
  deferral_gl_account_id?: string
  description?: string
  division?: RecordIdString
  effective_date?: IsoDateString
  financial_category?: RecordIdString
  financial_category_cm_id?: number
  gl_account_note?: string
  household?: RecordIdString
  household_cm_id?: number
  id: string
  is_reversed?: boolean
  payment_method?: RecordIdString
  person?: RecordIdString
  person_cm_id?: number
  post_date?: IsoDateString
  program_id?: number
  quantity?: number
  recognition_gl_account_id?: string
  reversal_date?: IsoDateString
  service_end_date?: IsoDateString
  service_start_date?: IsoDateString
  session?: RecordIdString
  session_cm_id?: number
  session_group?: RecordIdString
  transaction_note?: string
  transaction_number?: number
  unit_amount?: number
  updated: IsoAutoDateString
  year: number
}

export const GeoOverridesCategoryOptions = {
  city: 'city',
  school: 'school',
  congregation: 'congregation',
} as const
export type GeoOverridesCategoryOptions =
  (typeof GeoOverridesCategoryOptions)[keyof typeof GeoOverridesCategoryOptions]

export const GeoOverridesOverrideTypeOptions = {
  alias: 'alias',
  canonical: 'canonical',
  merge: 'merge',
  rejected: 'rejected',
} as const
export type GeoOverridesOverrideTypeOptions =
  (typeof GeoOverridesOverrideTypeOptions)[keyof typeof GeoOverridesOverrideTypeOptions]

export const GeoOverridesNominatimStatusOptions = {
  resolved: 'resolved',
  no_result: 'no_result',
  ambiguous: 'ambiguous',
} as const
export type GeoOverridesNominatimStatusOptions =
  (typeof GeoOverridesNominatimStatusOptions)[keyof typeof GeoOverridesNominatimStatusOptions]
export type GeoOverridesRecord = {
  address_country?: string
  canonical_name: string
  category: GeoOverridesCategoryOptions
  city?: string
  created: IsoAutoDateString
  id: string
  lat?: number
  lng?: number
  merged_into?: string
  nominatim_status?: GeoOverridesNominatimStatusOptions
  notes?: string
  override_type: GeoOverridesOverrideTypeOptions
  raw_value?: string
  state?: string
  updated: IsoAutoDateString
  year: number
}

export type HouseholdCustomValuesRecord = {
  created: IsoAutoDateString
  field_definition?: RecordIdString
  household?: RecordIdString
  id: string
  last_updated?: string
  updated: IsoAutoDateString
  value?: string
  year: number
}

export type HouseholdDemographicsRecord = {
  away_during_camp?: boolean
  away_from_date?: string
  away_location?: string
  away_phone?: string
  away_return_date?: string
  board_member?: boolean
  congregation_family?: string
  congregation_summer?: string
  created: IsoAutoDateString
  custody_family?: string
  custody_summer?: string
  family_description?: string
  family_description_other?: string
  form_filler?: string
  has_custody_considerations?: boolean
  household: RecordIdString
  id: string
  jcc_family?: string
  jcc_summer?: string
  jewish_affiliation?: string
  jewish_affiliation_other?: string
  jewish_identities?: string
  military_family?: boolean
  parent_immigrant?: boolean
  parent_immigrant_origin?: string
  person?: RecordIdString
  person_id?: number
  updated: IsoAutoDateString
  year: number
}

export type HouseholdsRecord<Taid_adults = unknown> = {
  aid_adults?: null | Taid_adults
  alternate_mailing_title?: string
  billing_address1?: string
  billing_address2?: string
  billing_city?: string
  billing_country?: string
  billing_mailing_title?: string
  billing_postal_code?: string
  billing_state?: string
  cm_id: number
  created: IsoAutoDateString
  greeting?: string
  household_phone?: string
  id: string
  mailing_title?: string
  retired_at?: IsoDateString
  updated: IsoAutoDateString
  year: number
}

export type JotformAnswersRecord<Tanswer_json = unknown> = {
  answer_json?: null | Tanswer_json
  answer_text?: string
  created: IsoAutoDateString
  id: string
  order?: number
  question_id: string
  question_text?: string
  question_type?: string
  submission: RecordIdString
  updated: IsoAutoDateString
}

export type JotformFormsRecord<
  Tfield_map = unknown,
  Tfield_map_meta = unknown,
  Tquestions = unknown,
> = {
  created: IsoAutoDateString
  enabled?: boolean
  field_map?: null | Tfield_map
  field_map_meta?: null | Tfield_map_meta
  form_id: string
  form_title?: string
  id: string
  last_pull_status?: string
  last_pulled_at?: IsoDateString
  questions?: null | Tquestions
  session_cm_id: number
  updated: IsoAutoDateString
  year: number
}

export const JotformSubmissionsMatchStatusOptions = {
  auto: 'auto',
  staff: 'staff',
  unmatched: 'unmatched',
  ignored: 'ignored',
  cancelled: 'cancelled',
  write_in: 'write_in',
} as const
export type JotformSubmissionsMatchStatusOptions =
  (typeof JotformSubmissionsMatchStatusOptions)[keyof typeof JotformSubmissionsMatchStatusOptions]
export type JotformSubmissionsRecord = {
  created: IsoAutoDateString
  form: RecordIdString
  id: string
  jotform_status?: string
  linked_at?: IsoDateString
  linked_by?: string
  match_status: JotformSubmissionsMatchStatusOptions
  match_tier?: number
  person_cm_id?: number
  registration_status?: string
  session_cm_id: number
  submission_id: string
  submitted_at: string
  updated: IsoAutoDateString
  updated_at?: string
  write_in_key?: string
  year: number
}

export type LockedGroupMembersRecord = {
  added_by?: string
  attendee: RecordIdString
  group: RecordIdString
  id: string
}

export type LockedGroupsRecord = {
  color: string
  created: IsoAutoDateString
  created_by?: string
  id: string
  name?: string
  scenario: RecordIdString
  session: RecordIdString
  updated: IsoAutoDateString
  year: number
}

export type LodgingAreasRecord = {
  code: string
  created: IsoAutoDateString
  id: string
  map_x?: number
  map_y?: number
  name: string
  sort_order?: number
  updated: IsoAutoDateString
  year: number
}

export type LodgingAssignmentHistoryRecord = {
  created: IsoAutoDateString
  detected_at: IsoDateString
  household_cm_id?: number
  id: string
  new_unit?: string
  old_unit?: string
  person_cm_id?: number
  session?: RecordIdString
  session_cm_id?: number
  source_field?: string
  year: number
}

export const LodgingAssignmentsSourceOptions = {
  campminder_sync: 'campminder_sync',
  jotform_sync: 'jotform_sync',
  staff_manual: 'staff_manual',
} as const
export type LodgingAssignmentsSourceOptions =
  (typeof LodgingAssignmentsSourceOptions)[keyof typeof LodgingAssignmentsSourceOptions]
export type LodgingAssignmentsRecord = {
  created: IsoAutoDateString
  household_cm_id?: number
  id: string
  party_size?: number
  person_cm_id?: number
  session: RecordIdString
  session_cm_id: number
  source?: LodgingAssignmentsSourceOptions
  staff_touched?: boolean
  units?: RecordIdString[]
  updated: IsoAutoDateString
  year: number
}

export const LodgingAssignmentsDraftSourceOptions = {
  campminder_sync: 'campminder_sync',
  jotform_sync: 'jotform_sync',
  staff_manual: 'staff_manual',
} as const
export type LodgingAssignmentsDraftSourceOptions =
  (typeof LodgingAssignmentsDraftSourceOptions)[keyof typeof LodgingAssignmentsDraftSourceOptions]
export type LodgingAssignmentsDraftRecord = {
  created: IsoAutoDateString
  household_cm_id?: number
  id: string
  party_size?: number
  person_cm_id?: number
  scenario: RecordIdString
  session: RecordIdString
  session_cm_id: number
  source?: LodgingAssignmentsDraftSourceOptions
  staff_touched?: boolean
  units?: RecordIdString[]
  updated: IsoAutoDateString
  year: number
}

export type LodgingAvailabilityRecord = {
  created: IsoAutoDateString
  family_available?: boolean
  id: string
  note?: string
  occupant_name?: string
  session: RecordIdString
  session_cm_id: number
  unit: RecordIdString
  updated: IsoAutoDateString
  year: number
}

export type LodgingFieldMappingsRecord = {
  created: IsoAutoDateString
  field_cm_id: number
  field_name?: string
  id: string
  is_enabled?: boolean
  last_seen_count?: number
  last_seen_year?: number
  note?: string
  prior_year_count?: number
  target?: string
  updated: IsoAutoDateString
}

export type LodgingFriendGroupMembersRecord = {
  added_by?: string
  created: IsoAutoDateString
  group: RecordIdString
  household_cm_id: number
  id: string
}

export const LodgingFriendGroupsSourceOptions = {
  staff_manual: 'staff_manual',
  proposed: 'proposed',
} as const
export type LodgingFriendGroupsSourceOptions =
  (typeof LodgingFriendGroupsSourceOptions)[keyof typeof LodgingFriendGroupsSourceOptions]
export type LodgingFriendGroupsRecord = {
  color: string
  created: IsoAutoDateString
  created_by?: string
  id: string
  name?: string
  session: RecordIdString
  session_cm_id: number
  source: LodgingFriendGroupsSourceOptions
  updated: IsoAutoDateString
  year: number
}

export const LodgingIngestIssuesKindOptions = {
  unresolved_alias: 'unresolved_alias',
  ambiguous_alias: 'ambiguous_alias',
  ambiguous_session: 'ambiguous_session',
  no_session: 'no_session',
  field_zero_values: 'field_zero_values',
  unknown_party: 'unknown_party',
  write_failed: 'write_failed',
  cabin_conflict: 'cabin_conflict',
} as const
export type LodgingIngestIssuesKindOptions =
  (typeof LodgingIngestIssuesKindOptions)[keyof typeof LodgingIngestIssuesKindOptions]
export type LodgingIngestIssuesRecord<Tcandidate_session_cm_ids = unknown> = {
  candidate_session_cm_ids?: null | Tcandidate_session_cm_ids
  confirmed_session_cm_id?: number
  created: IsoAutoDateString
  first_seen?: IsoDateString
  household_cm_id?: number
  id: string
  is_resolved?: boolean
  kind: LodgingIngestIssuesKindOptions
  last_seen?: IsoDateString
  occurrences?: number
  person_cm_id?: number
  raw_value?: string
  resolution_note?: string
  resolved_alias?: RecordIdString
  source_field?: string
  suggested_session?: RecordIdString
  updated: IsoAutoDateString
  year: number
}

export const LodgingNameMeaningsKindOptions = {
  units: 'units',
  building: 'building',
  ambiguous: 'ambiguous',
} as const
export type LodgingNameMeaningsKindOptions =
  (typeof LodgingNameMeaningsKindOptions)[keyof typeof LodgingNameMeaningsKindOptions]
export type LodgingNameMeaningsRecord<Tunit_codes = unknown> = {
  building_code?: string
  created: IsoAutoDateString
  id: string
  kind: LodgingNameMeaningsKindOptions
  lookup_key: string
  unit_codes?: null | Tunit_codes
  updated: IsoAutoDateString
  year: number
}

export const LodgingSessionStatusStatusOptions = {
  active: 'active',
  cancelled: 'cancelled',
} as const
export type LodgingSessionStatusStatusOptions =
  (typeof LodgingSessionStatusStatusOptions)[keyof typeof LodgingSessionStatusStatusOptions]
export type LodgingSessionStatusRecord = {
  created: IsoAutoDateString
  id: string
  session_cm_id: number
  status: LodgingSessionStatusStatusOptions
  updated: IsoAutoDateString
  year: number
}

export type LodgingSlotMergesRecord = {
  combined?: boolean
  id: string
  scenario?: RecordIdString
  session: RecordIdString
  session_cm_id: number
  unit: RecordIdString
  year: number
}

export type LodgingUnitAliasesRecord = {
  alias_string: string
  created: IsoAutoDateString
  id: string
  member_units: RecordIdString[]
  notes?: string
  source_field?: string
  updated: IsoAutoDateString
  valid_from_year?: number
  valid_to_year?: number
}

export const LodgingUnitsBathroomOptions = {
  none: 'none',
  private: 'private',
  shared: 'shared',
} as const
export type LodgingUnitsBathroomOptions =
  (typeof LodgingUnitsBathroomOptions)[keyof typeof LodgingUnitsBathroomOptions]

export const LodgingUnitsInventoryClassOptions = {
  family_pool: 'family_pool',
  staff_default: 'staff_default',
} as const
export type LodgingUnitsInventoryClassOptions =
  (typeof LodgingUnitsInventoryClassOptions)[keyof typeof LodgingUnitsInventoryClassOptions]

export const LodgingUnitsHasRampOptions = {
  yes: 'yes',
  no: 'no',
  partial: 'partial',
} as const
export type LodgingUnitsHasRampOptions =
  (typeof LodgingUnitsHasRampOptions)[keyof typeof LodgingUnitsHasRampOptions]

export const LodgingUnitsShareabilityOptions = {
  shareable: 'shareable',
  single_party: 'single_party',
} as const
export type LodgingUnitsShareabilityOptions =
  (typeof LodgingUnitsShareabilityOptions)[keyof typeof LodgingUnitsShareabilityOptions]
export type LodgingUnitsRecord<Tbeds = unknown> = {
  area: RecordIdString
  bathroom?: LodgingUnitsBathroomOptions
  bathroom_group?: string
  beds?: null | Tbeds
  code: string
  created: IsoAutoDateString
  default_combined?: boolean
  has_ac?: boolean
  has_changing_table?: boolean
  has_crib?: boolean
  has_fridge?: boolean
  has_heat?: boolean
  has_kitchen?: boolean
  has_lights?: boolean
  has_living_room?: boolean
  has_pack_play_space?: boolean
  has_plumbing?: boolean
  has_power?: boolean
  has_ramp?: LodgingUnitsHasRampOptions
  has_shared_fridge?: boolean
  has_space_heater?: boolean
  has_tub?: boolean
  id: string
  inventory_class?: LodgingUnitsInventoryClassOptions
  is_accessible?: boolean
  is_active?: boolean
  is_confirmed?: boolean
  is_container?: boolean
  is_weatherized?: boolean
  map_x?: number
  map_y?: number
  max_beds?: number
  name: string
  near_bathhouse?: boolean
  notes?: string
  parent_unit?: RecordIdString
  shareability?: LodgingUnitsShareabilityOptions
  sleeps?: number
  updated: IsoAutoDateString
  year: number
}

export type LodgingValueHistoryRecord = {
  created: IsoAutoDateString
  field_cm_id: number
  household_cm_id?: number
  id: string
  is_genesis?: boolean
  new_value?: string
  observed_at?: IsoDateString
  old_value?: string
  person_cm_id?: number
  source_changed_at?: string
  source_field?: string
  year: number
}

export type LodgingWriteInPushesRecord<Tchanges = unknown> = {
  changes: null | Tchanges
  created: IsoAutoDateString
  id: string
  pushed_by?: string
  scenario_id: string
  scenario_name?: string
  session_cm_id: number
  unpushed_at?: string
  updated: IsoAutoDateString
  year: number
}

export type LodgingWriteInsRecord = {
  created: IsoAutoDateString
  id: string
  note?: string
  occupant_name?: string
  party_size?: number
  session: RecordIdString
  session_cm_id: number
  unit: RecordIdString
  updated: IsoAutoDateString
  write_in_key?: string
  year: number
}

export type LodgingWriteInsDraftRecord = {
  created: IsoAutoDateString
  id: string
  note?: string
  occupant_name?: string
  party_size?: number
  scenario: RecordIdString
  session: RecordIdString
  session_cm_id: number
  unit: RecordIdString
  updated: IsoAutoDateString
  write_in_key?: string
  year: number
}

export const NormalizedMappingsCategoryOptions = {
  city: 'city',
  school: 'school',
  congregation: 'congregation',
} as const
export type NormalizedMappingsCategoryOptions =
  (typeof NormalizedMappingsCategoryOptions)[keyof typeof NormalizedMappingsCategoryOptions]
export type NormalizedMappingsRecord = {
  address_city?: string
  address_country?: string
  address_state?: string
  category: NormalizedMappingsCategoryOptions
  confidence?: number
  created: IsoAutoDateString
  id: string
  normalized_value: string
  original_value: string
  person?: RecordIdString
  session?: RecordIdString
  updated: IsoAutoDateString
  year: number
}

export const OriginalBunkRequestsFieldOptions = {
  bunk_request_form: 'bunk_request_form',
  staff_not_bunk_with: 'staff_not_bunk_with',
  bunking_notes: 'bunking_notes',
  internal_notes: 'internal_notes',
  socialize_with: 'socialize_with',
} as const
export type OriginalBunkRequestsFieldOptions =
  (typeof OriginalBunkRequestsFieldOptions)[keyof typeof OriginalBunkRequestsFieldOptions]
export type OriginalBunkRequestsRecord = {
  content: string
  content_changed?: boolean
  content_hash?: string
  created: IsoAutoDateString
  field: OriginalBunkRequestsFieldOptions
  id: string
  processed?: IsoDateString
  requester: RecordIdString
  updated: IsoAutoDateString
  year: number
}

export type PaymentMethodsRecord = {
  cm_id: number
  created: IsoAutoDateString
  id: string
  name?: string
  updated: IsoAutoDateString
}

export type PermissionDescriptionsRecord = {
  base_description?: string
  base_name?: string
  codename: string
  created: IsoAutoDateString
  description?: string
  id: string
  name?: string
  updated: IsoAutoDateString
}

export type PersonCustomValuesRecord = {
  created: IsoAutoDateString
  field_definition?: RecordIdString
  id: string
  last_updated?: string
  person?: RecordIdString
  updated: IsoAutoDateString
  value?: string
  year: number
}

export type PersonTagDefsRecord = {
  created: IsoAutoDateString
  id: string
  is_hidden?: boolean
  is_seasonal?: boolean
  last_updated_utc?: string
  name: string
  updated: IsoAutoDateString
}

export type PersonsRecord<Tparent_names = unknown, Traw_data = unknown, Trelatives = unknown> = {
  address_city?: string
  address_state?: string
  age?: number
  alternate_childhood_household?: RecordIdString
  birthdate?: string
  cm_id: number
  cm_lead_date?: string
  created: IsoAutoDateString
  division?: RecordIdString
  first_name: string
  gender?: string
  gender_identity_id?: number
  gender_identity_name?: string
  gender_identity_write_in?: string
  gender_pronoun_id?: number
  gender_pronoun_name?: string
  gender_pronoun_write_in?: string
  grade?: number
  grade_name?: string
  household?: RecordIdString
  household_id?: number
  id: string
  is_camper?: boolean
  last_name: string
  last_year_attended?: number
  lead_date?: string
  normalized_city?: string
  normalized_congregation?: string
  normalized_school?: string
  parent_names?: null | Tparent_names
  partition_id?: number
  preferred_name?: string
  primary_childhood_household?: RecordIdString
  primary_email?: string
  raw_data?: null | Traw_data
  relatives?: null | Trelatives
  retired_at?: IsoDateString
  school?: string
  secondary_email?: string
  tags?: RecordIdString[]
  tshirt_size?: string
  updated: IsoAutoDateString
  year: number
  years_at_camp?: number
}

export type QuestRegistrationsRecord = {
  any_medications?: string
  anything_else?: string
  away_before?: string
  away_explain?: string
  backpack_info?: string
  bad_camp_experiences?: string
  bar_mitzvah_month?: string
  bar_mitzvah_where?: string
  bar_mitzvah_year?: boolean
  biggest_accomplishment?: string
  biggest_concern?: string
  biggest_disappointment?: string
  biggest_hope?: string
  bus_alt_phone?: string
  bus_alt_pickup?: string
  bus_pickup_name?: string
  bus_pickup_phone?: string
  bus_pickup_relationship?: string
  change_since_last_year?: string
  child_matured?: string
  concerns_for_child?: string
  cook_chores?: string
  cook_chores_explain?: string
  cooperates_with_limits?: string
  created: IsoAutoDateString
  decision_attend?: string
  express_frustration?: string
  extracurricular?: string
  fears_anxieties?: string
  has_quester_before?: string
  how_can_help?: string
  how_much_child?: string
  id: string
  if_returning?: string
  least_looking_forward?: string
  make_friends_ease?: string
  make_friends_explain?: string
  most_looking_forward?: string
  parent_signature?: string
  person_id: number
  physical_limit_explain?: string
  physical_limitations?: string
  preferred_name?: string
  quester_signature?: string
  separation_explain?: string
  separation_reaction?: string
  situations_transitions?: string
  special_needs?: string
  techniques_limits?: string
  updated: IsoAutoDateString
  what_makes_angry?: string
  whose_decision?: string
  why_come?: string
  year: number
}

export type RolesRecord<Tpermissions = unknown> = {
  created: IsoAutoDateString
  description?: string
  id: string
  name: string
  permissions: null | Tpermissions
  slug: string
  updated: IsoAutoDateString
}

export type SavedScenariosRecord<Tmetadata = unknown> = {
  created: IsoAutoDateString
  description?: string
  id: string
  is_active?: boolean
  metadata?: null | Tmetadata
  name: string
  session: RecordIdString
  updated: IsoAutoDateString
  year: number
}

export type SessionGroupsRecord = {
  cm_id: number
  created: IsoAutoDateString
  description?: string
  id: string
  is_active?: boolean
  name: string
  sort_order?: number
  updated: IsoAutoDateString
  year: number
}

export const SessionLineagesRoleOptions = {
  member: 'member',
  part: 'part',
  placeholder: 'placeholder',
  duplicate: 'duplicate',
} as const
export type SessionLineagesRoleOptions =
  (typeof SessionLineagesRoleOptions)[keyof typeof SessionLineagesRoleOptions]
export type SessionLineagesRecord = {
  created: IsoAutoDateString
  id: string
  lineage_key: string
  lineage_season?: number
  note?: string
  reviewed_name?: string
  role: SessionLineagesRoleOptions
  session_cm_id: number
  updated: IsoAutoDateString
  year: number
}

export const SheetsWorkbooksWorkbookTypeOptions = {
  globals: 'globals',
  year: 'year',
  fc_roster: 'fc_roster',
} as const
export type SheetsWorkbooksWorkbookTypeOptions =
  (typeof SheetsWorkbooksWorkbookTypeOptions)[keyof typeof SheetsWorkbooksWorkbookTypeOptions]

export const SheetsWorkbooksStatusOptions = {
  ok: 'ok',
  error: 'error',
  syncing: 'syncing',
} as const
export type SheetsWorkbooksStatusOptions =
  (typeof SheetsWorkbooksStatusOptions)[keyof typeof SheetsWorkbooksStatusOptions]
export type SheetsWorkbooksRecord = {
  created: IsoAutoDateString
  error_message?: string
  id: string
  last_sync: IsoAutoDateString
  session_cm_id?: number
  spreadsheet_id: string
  status?: SheetsWorkbooksStatusOptions
  tab_count?: number
  title: string
  total_records?: number
  url?: string
  workbook_type: SheetsWorkbooksWorkbookTypeOptions
  year?: number
}

export const SolverRunsStatusOptions = {
  pending: 'pending',
  running: 'running',
  success: 'success',
  failed: 'failed',
  error: 'error',
  cancelled: 'cancelled',
} as const
export type SolverRunsStatusOptions =
  (typeof SolverRunsStatusOptions)[keyof typeof SolverRunsStatusOptions]
export type SolverRunsRecord<
  Tassignment_counts = unknown,
  Tdetails = unknown,
  Terror = unknown,
  Tlogs = unknown,
  Tresult = unknown,
  Tstats = unknown,
> = {
  assignment_counts?: null | Tassignment_counts
  break_glass_used?: boolean
  completed_at?: IsoDateString
  created: IsoAutoDateString
  details?: null | Tdetails
  error?: null | Terror
  id: string
  infeasibility_diagnosis?: string
  logs?: null | Tlogs
  overflow_used?: number
  progress?: number
  result?: null | Tresult
  run_id: string
  run_type?: string
  scenario?: RecordIdString
  session?: RecordIdString
  session_id?: number
  started_at?: IsoDateString
  stats?: null | Tstats
  status?: SolverRunsStatusOptions
  triggered_by?: string
  updated: IsoAutoDateString
  year: number
}

export const StaffStatusOptions = {
  active: 'active',
  resigned: 'resigned',
  dismissed: 'dismissed',
  cancelled: 'cancelled',
} as const
export type StaffStatusOptions = (typeof StaffStatusOptions)[keyof typeof StaffStatusOptions]

export const StaffInternationalOptions = {
  domestic: 'domestic',
  international: 'international',
} as const
export type StaffInternationalOptions =
  (typeof StaffInternationalOptions)[keyof typeof StaffInternationalOptions]
export type StaffRecord = {
  bunk_staff?: boolean
  bunks?: RecordIdString[]
  contract_due_date?: IsoDateString
  contract_in_date?: IsoDateString
  contract_out_date?: IsoDateString
  created: IsoAutoDateString
  division?: RecordIdString
  employment_end_date?: IsoDateString
  employment_start_date?: IsoDateString
  hire_date?: IsoDateString
  id: string
  international?: StaffInternationalOptions
  organizational_category?: RecordIdString
  person?: RecordIdString
  person_id?: number
  position1?: RecordIdString
  position2?: RecordIdString
  salary?: number
  status?: StaffStatusOptions
  status_id?: number
  updated: IsoAutoDateString
  year: number
  years?: number
}

export type StaffApplicationsRecord = {
  activity_program?: string
  advice_would_give?: string
  autobiography?: string
  can_work_dates?: string
  cant_work_explain?: string
  closest_friend?: string
  community_means?: string
  created: IsoAutoDateString
  dietary_needs?: string
  dietary_needs_other?: string
  favorite_camper_moment?: string
  how_look_at_camp?: string
  id: string
  jedi_new_staff?: string
  jedi_returner?: string
  jewish_community?: string
  languages?: string
  last_summer_learned?: string
  over_18?: boolean
  over_21?: boolean
  person_id: number
  position_pref_1?: string
  position_pref_2?: string
  position_pref_3?: string
  qualification_changes?: string
  qualifications?: string
  ref_1_email?: string
  ref_1_name?: string
  ref_1_phone?: string
  ref_1_relationship?: string
  ref_1_years?: string
  since_camp?: string
  someone_admire?: string
  spiritual_moment?: string
  staff: RecordIdString
  stress_response?: string
  stress_situation?: string
  tawonga_makes_think?: string
  three_rules?: string
  updated: IsoAutoDateString
  why_tawonga?: string
  why_work_again?: string
  wish_knew?: string
  work_dates_driver?: string
  work_dates_kitchen_supervisor?: boolean
  work_dates_supervisor?: string
  work_dates_wild?: string
  work_expectations?: string
  working_across_differences?: string
  year: number
}

export type StaffOrgCategoriesRecord = {
  cm_id: number
  created: IsoAutoDateString
  id: string
  name: string
  updated: IsoAutoDateString
}

export type StaffPositionsRecord = {
  cm_id: number
  created: IsoAutoDateString
  id: string
  name: string
  program_area?: RecordIdString
  updated: IsoAutoDateString
}

export type StaffProgramAreasRecord = {
  cm_id: number
  created: IsoAutoDateString
  id: string
  name: string
  updated: IsoAutoDateString
}

export type StaffSkillsRecord = {
  can_teach?: boolean
  created: IsoAutoDateString
  first_name?: string
  id: string
  is_certified?: boolean
  is_experienced?: boolean
  is_intermediate?: boolean
  last_name?: string
  person?: RecordIdString
  person_id: number
  raw_value?: string
  skill_cm_id: number
  skill_name: string
  updated: IsoAutoDateString
  year: number
}

export type StaffVehicleInfoRecord = {
  can_bring_others?: string
  created: IsoAutoDateString
  driver_name?: string
  driving_to_camp?: boolean
  how_getting_to_camp?: string
  id: string
  license_plate?: string
  person_id: number
  ride_from?: string
  staff: RecordIdString
  transport_notes?: string
  updated: IsoAutoDateString
  vehicle_make?: string
  vehicle_model?: string
  which_friend?: string
  year: number
}

export const SubjectNotesSubjectKindOptions = {
  person: 'person',
  household: 'household',
} as const
export type SubjectNotesSubjectKindOptions =
  (typeof SubjectNotesSubjectKindOptions)[keyof typeof SubjectNotesSubjectKindOptions]
export type SubjectNotesRecord = {
  body: string
  created: IsoAutoDateString
  id: string
  scenario?: RecordIdString
  session_cm_id: number
  subject_cm_id: number
  subject_kind: SubjectNotesSubjectKindOptions
  updated: IsoAutoDateString
  updated_by?: string
  year: number
}

export const SyncRunsStatusOptions = {
  success: 'success',
  failed: 'failed',
} as const
export type SyncRunsStatusOptions =
  (typeof SyncRunsStatusOptions)[keyof typeof SyncRunsStatusOptions]

export const SyncRunsTriggerOptions = {
  hourly: 'hourly',
  daily: 'daily',
  weekly: 'weekly',
  custom_values: 'custom_values',
  historical: 'historical',
  manual: 'manual',
} as const
export type SyncRunsTriggerOptions =
  (typeof SyncRunsTriggerOptions)[keyof typeof SyncRunsTriggerOptions]
export type SyncRunsRecord<Tsub_stats = unknown> = {
  aid_ledger_warnings_count?: number
  already_processed_count?: number
  batch_id: string
  created: IsoAutoDateString
  created_count?: number
  deleted_count?: number
  dry_run?: boolean
  duration?: number
  ended?: IsoDateString
  error?: string
  errors_count?: number
  expanded_count?: number
  forced?: boolean
  id: string
  lodging_prod_audit_warnings_count?: number
  prod_audit_warnings_count?: number
  rejected_count?: number
  service: string
  session?: string
  skipped_count?: number
  started?: IsoDateString
  status: SyncRunsStatusOptions
  sub_stats?: null | Tsub_stats
  trigger: SyncRunsTriggerOptions
  updated: IsoAutoDateString
  updated_count?: number
  year: number
}

export type UserRolesRecord = {
  created: IsoAutoDateString
  id: string
  role: RecordIdString
  updated: IsoAutoDateString
  user: RecordIdString
}

export type UsersRecord<Tcached_permissions = unknown> = {
  avatar?: FileNameString
  cached_permissions?: null | Tcached_permissions
  created: IsoAutoDateString
  email: string
  emailVisibility?: boolean
  id: string
  is_admin?: boolean
  last_login?: IsoDateString
  last_seen?: IsoDateString
  name?: string
  password: string
  tokenKey: string
  updated: IsoAutoDateString
  verified?: boolean
}

// Response types include system fields and match responses from the PocketBase API
export type AuthoriginsResponse<Texpand = unknown> = Required<AuthoriginsRecord> &
  BaseSystemFields<Texpand>
export type ExternalauthsResponse<Texpand = unknown> = Required<ExternalauthsRecord> &
  BaseSystemFields<Texpand>
export type MfasResponse<Texpand = unknown> = Required<MfasRecord> & BaseSystemFields<Texpand>
export type OtpsResponse<Texpand = unknown> = Required<OtpsRecord> & BaseSystemFields<Texpand>
export type SuperusersResponse<Texpand = unknown> = Required<SuperusersRecord> &
  AuthSystemFields<Texpand>
export type AdminAuditLogResponse<
  Tafter = unknown,
  Tbefore = unknown,
  Tdetail = unknown,
  Texpand = unknown,
> = Required<AdminAuditLogRecord<Tafter, Tbefore, Tdetail>> & BaseSystemFields<Texpand>
export type AidApplicationCorrectionsResponse<Texpand = unknown> =
  Required<AidApplicationCorrectionsRecord> & BaseSystemFields<Texpand>
export type AidApplicationsResponse<
  Tanswers = unknown,
  Tflags = unknown,
  Tmember_person_cm_ids = unknown,
  Texpand = unknown,
> = Required<AidApplicationsRecord<Tanswers, Tflags, Tmember_person_cm_ids>> &
  BaseSystemFields<Texpand>
export type AidArrivalCurvesResponse<Tpoints = unknown, Texpand = unknown> = Required<
  AidArrivalCurvesRecord<Tpoints>
> &
  BaseSystemFields<Texpand>
export type AidAttributionOverridesResponse<Tsplit = unknown, Texpand = unknown> = Required<
  AidAttributionOverridesRecord<Tsplit>
> &
  BaseSystemFields<Texpand>
export type AidCancellationsResponse<Texpand = unknown> = Required<AidCancellationsRecord> &
  BaseSystemFields<Texpand>
export type AidChangeLogResponse<Tafter = unknown, Tbefore = unknown, Texpand = unknown> = Required<
  AidChangeLogRecord<Tafter, Tbefore>
> &
  BaseSystemFields<Texpand>
export type AidDecisionsResponse<Tsnapshot = unknown, Texpand = unknown> = Required<
  AidDecisionsRecord<Tsnapshot>
> &
  BaseSystemFields<Texpand>
export type AidFlagDispositionsResponse<Texpand = unknown> = Required<AidFlagDispositionsRecord> &
  BaseSystemFields<Texpand>
export type AidFormResponsesResponse<
  Tmatch_candidates = unknown,
  Tparse_notes = unknown,
  Treported_income_fields = unknown,
  Texpand = unknown,
> = Required<AidFormResponsesRecord<Tmatch_candidates, Tparse_notes, Treported_income_fields>> &
  BaseSystemFields<Texpand>
export type AidFundTermsResponse<Tprogram_families = unknown, Texpand = unknown> = Required<
  AidFundTermsRecord<Tprogram_families>
> &
  BaseSystemFields<Texpand>
export type AidGoogleFormsResponse<
  Tchoice_map = unknown,
  Tquestion_map = unknown,
  Texpand = unknown,
> = Required<AidGoogleFormsRecord<Tchoice_map, Tquestion_map>> & BaseSystemFields<Texpand>
export type AidGrantPlacementsResponse<Tplacement = unknown, Texpand = unknown> = Required<
  AidGrantPlacementsRecord<Tplacement>
> &
  BaseSystemFields<Texpand>
export type AidGrantorsResponse<Texpand = unknown> = Required<AidGrantorsRecord> &
  BaseSystemFields<Texpand>
export type AidGrantsResponse<Texpand = unknown> = Required<AidGrantsRecord> &
  BaseSystemFields<Texpand>
export type AidHoldEventsResponse<Tfact = unknown, Texpand = unknown> = Required<
  AidHoldEventsRecord<Tfact>
> &
  BaseSystemFields<Texpand>
export type AidHouseholdLinksResponse<Texpand = unknown> = Required<AidHouseholdLinksRecord> &
  BaseSystemFields<Texpand>
export type AidIntakeGapReviewsResponse<Texpand = unknown> = Required<AidIntakeGapReviewsRecord> &
  BaseSystemFields<Texpand>
export type AidPayerSharesResponse<Texpand = unknown> = Required<AidPayerSharesRecord> &
  BaseSystemFields<Texpand>
export type AidPostingsResponse<
  Tcandidate_program_families = unknown,
  Tflags = unknown,
  Texpand = unknown,
> = Required<AidPostingsRecord<Tcandidate_program_families, Tflags>> & BaseSystemFields<Texpand>
export type AidRaisedHoldsResponse<Texpand = unknown> = Required<AidRaisedHoldsRecord> &
  BaseSystemFields<Texpand>
export type AidRegistrationAskHistoryResponse<Texpand = unknown> =
  Required<AidRegistrationAskHistoryRecord> & BaseSystemFields<Texpand>
export type AidReportDefinitionsResponse<Tcolumns = unknown, Texpand = unknown> = Required<
  AidReportDefinitionsRecord<Tcolumns>
> &
  BaseSystemFields<Texpand>
export type AidReportedHistoryResponse<Texpand = unknown> = Required<AidReportedHistoryRecord> &
  BaseSystemFields<Texpand>
export type AidReportedRecipientsResponse<Texpand = unknown> =
  Required<AidReportedRecipientsRecord> & BaseSystemFields<Texpand>
export type AidRequestAdditionsResponse<Texpand = unknown> = Required<AidRequestAdditionsRecord> &
  BaseSystemFields<Texpand>
export type AidRequestsResponse<
  Tanswers = unknown,
  Tequity = unknown,
  Tflags = unknown,
  Texpand = unknown,
> = Required<AidRequestsRecord<Tanswers, Tequity, Tflags>> & BaseSystemFields<Texpand>
export type AidRulesResponse<
  Tdocument = unknown,
  Tsection_status = unknown,
  Texpand = unknown,
> = Required<AidRulesRecord<Tdocument, Tsection_status>> & BaseSystemFields<Texpand>
export type AidScenarioOptionsResponse<
  Tdocument = unknown,
  Tresults = unknown,
  Tround1_by_request = unknown,
  Texpand = unknown,
> = Required<AidScenarioOptionsRecord<Tdocument, Tresults, Tround1_by_request>> &
  BaseSystemFields<Texpand>
export type AidScenarioSnapshotsResponse<Tinputs = unknown, Texpand = unknown> = Required<
  AidScenarioSnapshotsRecord<Tinputs>
> &
  BaseSystemFields<Texpand>
export type AidScenarioTrailResponse<
  Tdocument = unknown,
  Tresults = unknown,
  Texpand = unknown,
> = Required<AidScenarioTrailRecord<Tdocument, Tresults>> & BaseSystemFields<Texpand>
export type AidSessionCapacityResponse<Texpand = unknown> = Required<AidSessionCapacityRecord> &
  BaseSystemFields<Texpand>
export type AidSourcesResponse<Texpand = unknown> = Required<AidSourcesRecord> &
  BaseSystemFields<Texpand>
export type AttendeeStatusHistoryResponse<Texpand = unknown> =
  Required<AttendeeStatusHistoryRecord> & BaseSystemFields<Texpand>
export type AttendeesResponse<Texpand = unknown> = Required<AttendeesRecord> &
  BaseSystemFields<Texpand>
export type BunkAssignmentsResponse<Texpand = unknown> = Required<BunkAssignmentsRecord> &
  BaseSystemFields<Texpand>
export type BunkAssignmentsDraftResponse<Texpand = unknown> = Required<BunkAssignmentsDraftRecord> &
  BaseSystemFields<Texpand>
export type BunkPlansResponse<Texpand = unknown> = Required<BunkPlansRecord> &
  BaseSystemFields<Texpand>
export type BunkRequestSourcesResponse<Texpand = unknown> = Required<BunkRequestSourcesRecord> &
  BaseSystemFields<Texpand>
export type BunkRequestsResponse<
  Tai_p1_reasoning = unknown,
  Tai_p3_reasoning = unknown,
  Tconfidence_explanation = unknown,
  Tkeywords_found = unknown,
  Tmetadata = unknown,
  Tsource_fields = unknown,
  Texpand = unknown,
> = Required<
  BunkRequestsRecord<
    Tai_p1_reasoning,
    Tai_p3_reasoning,
    Tconfidence_explanation,
    Tkeywords_found,
    Tmetadata,
    Tsource_fields
  >
> &
  BaseSystemFields<Texpand>
export type BunksResponse<Texpand = unknown> = Required<BunksRecord> & BaseSystemFields<Texpand>
export type CampSessionsResponse<Texpand = unknown> = Required<CampSessionsRecord> &
  BaseSystemFields<Texpand>
export type CamperDietaryResponse<Texpand = unknown> = Required<CamperDietaryRecord> &
  BaseSystemFields<Texpand>
export type CamperTransportationResponse<Texpand = unknown> = Required<CamperTransportationRecord> &
  BaseSystemFields<Texpand>
export type ConfigResponse<Tmetadata = unknown, Tvalue = unknown, Texpand = unknown> = Required<
  ConfigRecord<Tmetadata, Tvalue>
> &
  BaseSystemFields<Texpand>
export type ConfigSectionsResponse<Texpand = unknown> = Required<ConfigSectionsRecord> &
  BaseSystemFields<Texpand>
export type CustomFieldDefsResponse<Texpand = unknown> = Required<CustomFieldDefsRecord> &
  BaseSystemFields<Texpand>
export type DebugParseResultsResponse<
  Tai_raw_response = unknown,
  Tparsed_intents = unknown,
  Texpand = unknown,
> = Required<DebugParseResultsRecord<Tai_raw_response, Tparsed_intents>> & BaseSystemFields<Texpand>
export type DebugPipelineRunsResponse<
  Tsession_breakdown = unknown,
  Tsource_fields = unknown,
  Tstatus_breakdown = unknown,
  Texpand = unknown,
> = Required<DebugPipelineRunsRecord<Tsession_breakdown, Tsource_fields, Tstatus_breakdown>> &
  BaseSystemFields<Texpand>
export type DebugPipelineSummaryResponse<Texpand = unknown> = Required<DebugPipelineSummaryRecord> &
  BaseSystemFields<Texpand>
export type DebugPipelineTracesResponse<Ttrace_data = unknown, Texpand = unknown> = Required<
  DebugPipelineTracesRecord<Ttrace_data>
> &
  BaseSystemFields<Texpand>
export type DivisionsResponse<Texpand = unknown> = Required<DivisionsRecord> &
  BaseSystemFields<Texpand>
export type EnrollmentSnapshotsResponse<Texpand = unknown> = Required<EnrollmentSnapshotsRecord> &
  BaseSystemFields<Texpand>
export type FamilyCampAdultsResponse<Tattribute_conflicts = unknown, Texpand = unknown> = Required<
  FamilyCampAdultsRecord<Tattribute_conflicts>
> &
  BaseSystemFields<Texpand>
export type FamilyCampMedicalResponse<Texpand = unknown> = Required<FamilyCampMedicalRecord> &
  BaseSystemFields<Texpand>
export type FamilyCampRegistrationsResponse<Texpand = unknown> =
  Required<FamilyCampRegistrationsRecord> & BaseSystemFields<Texpand>
export type FinancialAidApplicationsResponse<
  Tcarryover_last_updated = unknown,
  Treported_income_fields = unknown,
  Texpand = unknown,
> = Required<FinancialAidApplicationsRecord<Tcarryover_last_updated, Treported_income_fields>> &
  BaseSystemFields<Texpand>
export type FinancialCategoriesResponse<Texpand = unknown> = Required<FinancialCategoriesRecord> &
  BaseSystemFields<Texpand>
export type FinancialTransactionsResponse<Texpand = unknown> =
  Required<FinancialTransactionsRecord> & BaseSystemFields<Texpand>
export type GeoOverridesResponse<Texpand = unknown> = Required<GeoOverridesRecord> &
  BaseSystemFields<Texpand>
export type HouseholdCustomValuesResponse<Texpand = unknown> =
  Required<HouseholdCustomValuesRecord> & BaseSystemFields<Texpand>
export type HouseholdDemographicsResponse<Texpand = unknown> =
  Required<HouseholdDemographicsRecord> & BaseSystemFields<Texpand>
export type HouseholdsResponse<Taid_adults = unknown, Texpand = unknown> = Required<
  HouseholdsRecord<Taid_adults>
> &
  BaseSystemFields<Texpand>
export type JotformAnswersResponse<Tanswer_json = unknown, Texpand = unknown> = Required<
  JotformAnswersRecord<Tanswer_json>
> &
  BaseSystemFields<Texpand>
export type JotformFormsResponse<
  Tfield_map = unknown,
  Tfield_map_meta = unknown,
  Tquestions = unknown,
  Texpand = unknown,
> = Required<JotformFormsRecord<Tfield_map, Tfield_map_meta, Tquestions>> &
  BaseSystemFields<Texpand>
export type JotformSubmissionsResponse<Texpand = unknown> = Required<JotformSubmissionsRecord> &
  BaseSystemFields<Texpand>
export type LockedGroupMembersResponse<Texpand = unknown> = Required<LockedGroupMembersRecord> &
  BaseSystemFields<Texpand>
export type LockedGroupsResponse<Texpand = unknown> = Required<LockedGroupsRecord> &
  BaseSystemFields<Texpand>
export type LodgingAreasResponse<Texpand = unknown> = Required<LodgingAreasRecord> &
  BaseSystemFields<Texpand>
export type LodgingAssignmentHistoryResponse<Texpand = unknown> =
  Required<LodgingAssignmentHistoryRecord> & BaseSystemFields<Texpand>
export type LodgingAssignmentsResponse<Texpand = unknown> = Required<LodgingAssignmentsRecord> &
  BaseSystemFields<Texpand>
export type LodgingAssignmentsDraftResponse<Texpand = unknown> =
  Required<LodgingAssignmentsDraftRecord> & BaseSystemFields<Texpand>
export type LodgingAvailabilityResponse<Texpand = unknown> = Required<LodgingAvailabilityRecord> &
  BaseSystemFields<Texpand>
export type LodgingFieldMappingsResponse<Texpand = unknown> = Required<LodgingFieldMappingsRecord> &
  BaseSystemFields<Texpand>
export type LodgingFriendGroupMembersResponse<Texpand = unknown> =
  Required<LodgingFriendGroupMembersRecord> & BaseSystemFields<Texpand>
export type LodgingFriendGroupsResponse<Texpand = unknown> = Required<LodgingFriendGroupsRecord> &
  BaseSystemFields<Texpand>
export type LodgingIngestIssuesResponse<
  Tcandidate_session_cm_ids = unknown,
  Texpand = unknown,
> = Required<LodgingIngestIssuesRecord<Tcandidate_session_cm_ids>> & BaseSystemFields<Texpand>
export type LodgingNameMeaningsResponse<Tunit_codes = unknown, Texpand = unknown> = Required<
  LodgingNameMeaningsRecord<Tunit_codes>
> &
  BaseSystemFields<Texpand>
export type LodgingSessionStatusResponse<Texpand = unknown> = Required<LodgingSessionStatusRecord> &
  BaseSystemFields<Texpand>
export type LodgingSlotMergesResponse<Texpand = unknown> = Required<LodgingSlotMergesRecord> &
  BaseSystemFields<Texpand>
export type LodgingUnitAliasesResponse<Texpand = unknown> = Required<LodgingUnitAliasesRecord> &
  BaseSystemFields<Texpand>
export type LodgingUnitsResponse<Tbeds = unknown, Texpand = unknown> = Required<
  LodgingUnitsRecord<Tbeds>
> &
  BaseSystemFields<Texpand>
export type LodgingValueHistoryResponse<Texpand = unknown> = Required<LodgingValueHistoryRecord> &
  BaseSystemFields<Texpand>
export type LodgingWriteInPushesResponse<Tchanges = unknown, Texpand = unknown> = Required<
  LodgingWriteInPushesRecord<Tchanges>
> &
  BaseSystemFields<Texpand>
export type LodgingWriteInsResponse<Texpand = unknown> = Required<LodgingWriteInsRecord> &
  BaseSystemFields<Texpand>
export type LodgingWriteInsDraftResponse<Texpand = unknown> = Required<LodgingWriteInsDraftRecord> &
  BaseSystemFields<Texpand>
export type NormalizedMappingsResponse<Texpand = unknown> = Required<NormalizedMappingsRecord> &
  BaseSystemFields<Texpand>
export type OriginalBunkRequestsResponse<Texpand = unknown> = Required<OriginalBunkRequestsRecord> &
  BaseSystemFields<Texpand>
export type PaymentMethodsResponse<Texpand = unknown> = Required<PaymentMethodsRecord> &
  BaseSystemFields<Texpand>
export type PermissionDescriptionsResponse<Texpand = unknown> =
  Required<PermissionDescriptionsRecord> & BaseSystemFields<Texpand>
export type PersonCustomValuesResponse<Texpand = unknown> = Required<PersonCustomValuesRecord> &
  BaseSystemFields<Texpand>
export type PersonTagDefsResponse<Texpand = unknown> = Required<PersonTagDefsRecord> &
  BaseSystemFields<Texpand>
export type PersonsResponse<
  Tparent_names = unknown,
  Traw_data = unknown,
  Trelatives = unknown,
  Texpand = unknown,
> = Required<PersonsRecord<Tparent_names, Traw_data, Trelatives>> & BaseSystemFields<Texpand>
export type QuestRegistrationsResponse<Texpand = unknown> = Required<QuestRegistrationsRecord> &
  BaseSystemFields<Texpand>
export type RolesResponse<Tpermissions = unknown, Texpand = unknown> = Required<
  RolesRecord<Tpermissions>
> &
  BaseSystemFields<Texpand>
export type SavedScenariosResponse<Tmetadata = unknown, Texpand = unknown> = Required<
  SavedScenariosRecord<Tmetadata>
> &
  BaseSystemFields<Texpand>
export type SessionGroupsResponse<Texpand = unknown> = Required<SessionGroupsRecord> &
  BaseSystemFields<Texpand>
export type SessionLineagesResponse<Texpand = unknown> = Required<SessionLineagesRecord> &
  BaseSystemFields<Texpand>
export type SheetsWorkbooksResponse<Texpand = unknown> = Required<SheetsWorkbooksRecord> &
  BaseSystemFields<Texpand>
export type SolverRunsResponse<
  Tassignment_counts = unknown,
  Tdetails = unknown,
  Terror = unknown,
  Tlogs = unknown,
  Tresult = unknown,
  Tstats = unknown,
  Texpand = unknown,
> = Required<SolverRunsRecord<Tassignment_counts, Tdetails, Terror, Tlogs, Tresult, Tstats>> &
  BaseSystemFields<Texpand>
export type StaffResponse<Texpand = unknown> = Required<StaffRecord> & BaseSystemFields<Texpand>
export type StaffApplicationsResponse<Texpand = unknown> = Required<StaffApplicationsRecord> &
  BaseSystemFields<Texpand>
export type StaffOrgCategoriesResponse<Texpand = unknown> = Required<StaffOrgCategoriesRecord> &
  BaseSystemFields<Texpand>
export type StaffPositionsResponse<Texpand = unknown> = Required<StaffPositionsRecord> &
  BaseSystemFields<Texpand>
export type StaffProgramAreasResponse<Texpand = unknown> = Required<StaffProgramAreasRecord> &
  BaseSystemFields<Texpand>
export type StaffSkillsResponse<Texpand = unknown> = Required<StaffSkillsRecord> &
  BaseSystemFields<Texpand>
export type StaffVehicleInfoResponse<Texpand = unknown> = Required<StaffVehicleInfoRecord> &
  BaseSystemFields<Texpand>
export type SubjectNotesResponse<Texpand = unknown> = Required<SubjectNotesRecord> &
  BaseSystemFields<Texpand>
export type SyncRunsResponse<Tsub_stats = unknown, Texpand = unknown> = Required<
  SyncRunsRecord<Tsub_stats>
> &
  BaseSystemFields<Texpand>
export type UserRolesResponse<Texpand = unknown> = Required<UserRolesRecord> &
  BaseSystemFields<Texpand>
export type UsersResponse<Tcached_permissions = unknown, Texpand = unknown> = Required<
  UsersRecord<Tcached_permissions>
> &
  AuthSystemFields<Texpand>

// Types containing all Records and Responses, useful for creating typing helper functions

export type CollectionRecords = {
  _authOrigins: AuthoriginsRecord
  _externalAuths: ExternalauthsRecord
  _mfas: MfasRecord
  _otps: OtpsRecord
  _superusers: SuperusersRecord
  admin_audit_log: AdminAuditLogRecord
  aid_application_corrections: AidApplicationCorrectionsRecord
  aid_applications: AidApplicationsRecord
  aid_arrival_curves: AidArrivalCurvesRecord
  aid_attribution_overrides: AidAttributionOverridesRecord
  aid_cancellations: AidCancellationsRecord
  aid_change_log: AidChangeLogRecord
  aid_decisions: AidDecisionsRecord
  aid_flag_dispositions: AidFlagDispositionsRecord
  aid_form_responses: AidFormResponsesRecord
  aid_fund_terms: AidFundTermsRecord
  aid_google_forms: AidGoogleFormsRecord
  aid_grant_placements: AidGrantPlacementsRecord
  aid_grantors: AidGrantorsRecord
  aid_grants: AidGrantsRecord
  aid_hold_events: AidHoldEventsRecord
  aid_household_links: AidHouseholdLinksRecord
  aid_intake_gap_reviews: AidIntakeGapReviewsRecord
  aid_payer_shares: AidPayerSharesRecord
  aid_postings: AidPostingsRecord
  aid_raised_holds: AidRaisedHoldsRecord
  aid_registration_ask_history: AidRegistrationAskHistoryRecord
  aid_report_definitions: AidReportDefinitionsRecord
  aid_reported_history: AidReportedHistoryRecord
  aid_reported_recipients: AidReportedRecipientsRecord
  aid_request_additions: AidRequestAdditionsRecord
  aid_requests: AidRequestsRecord
  aid_rules: AidRulesRecord
  aid_scenario_options: AidScenarioOptionsRecord
  aid_scenario_snapshots: AidScenarioSnapshotsRecord
  aid_scenario_trail: AidScenarioTrailRecord
  aid_session_capacity: AidSessionCapacityRecord
  aid_sources: AidSourcesRecord
  attendee_status_history: AttendeeStatusHistoryRecord
  attendees: AttendeesRecord
  bunk_assignments: BunkAssignmentsRecord
  bunk_assignments_draft: BunkAssignmentsDraftRecord
  bunk_plans: BunkPlansRecord
  bunk_request_sources: BunkRequestSourcesRecord
  bunk_requests: BunkRequestsRecord
  bunks: BunksRecord
  camp_sessions: CampSessionsRecord
  camper_dietary: CamperDietaryRecord
  camper_transportation: CamperTransportationRecord
  config: ConfigRecord
  config_sections: ConfigSectionsRecord
  custom_field_defs: CustomFieldDefsRecord
  debug_parse_results: DebugParseResultsRecord
  debug_pipeline_runs: DebugPipelineRunsRecord
  debug_pipeline_summary: DebugPipelineSummaryRecord
  debug_pipeline_traces: DebugPipelineTracesRecord
  divisions: DivisionsRecord
  enrollment_snapshots: EnrollmentSnapshotsRecord
  family_camp_adults: FamilyCampAdultsRecord
  family_camp_medical: FamilyCampMedicalRecord
  family_camp_registrations: FamilyCampRegistrationsRecord
  financial_aid_applications: FinancialAidApplicationsRecord
  financial_categories: FinancialCategoriesRecord
  financial_transactions: FinancialTransactionsRecord
  geo_overrides: GeoOverridesRecord
  household_custom_values: HouseholdCustomValuesRecord
  household_demographics: HouseholdDemographicsRecord
  households: HouseholdsRecord
  jotform_answers: JotformAnswersRecord
  jotform_forms: JotformFormsRecord
  jotform_submissions: JotformSubmissionsRecord
  locked_group_members: LockedGroupMembersRecord
  locked_groups: LockedGroupsRecord
  lodging_areas: LodgingAreasRecord
  lodging_assignment_history: LodgingAssignmentHistoryRecord
  lodging_assignments: LodgingAssignmentsRecord
  lodging_assignments_draft: LodgingAssignmentsDraftRecord
  lodging_availability: LodgingAvailabilityRecord
  lodging_field_mappings: LodgingFieldMappingsRecord
  lodging_friend_group_members: LodgingFriendGroupMembersRecord
  lodging_friend_groups: LodgingFriendGroupsRecord
  lodging_ingest_issues: LodgingIngestIssuesRecord
  lodging_name_meanings: LodgingNameMeaningsRecord
  lodging_session_status: LodgingSessionStatusRecord
  lodging_slot_merges: LodgingSlotMergesRecord
  lodging_unit_aliases: LodgingUnitAliasesRecord
  lodging_units: LodgingUnitsRecord
  lodging_value_history: LodgingValueHistoryRecord
  lodging_write_in_pushes: LodgingWriteInPushesRecord
  lodging_write_ins: LodgingWriteInsRecord
  lodging_write_ins_draft: LodgingWriteInsDraftRecord
  normalized_mappings: NormalizedMappingsRecord
  original_bunk_requests: OriginalBunkRequestsRecord
  payment_methods: PaymentMethodsRecord
  permission_descriptions: PermissionDescriptionsRecord
  person_custom_values: PersonCustomValuesRecord
  person_tag_defs: PersonTagDefsRecord
  persons: PersonsRecord
  quest_registrations: QuestRegistrationsRecord
  roles: RolesRecord
  saved_scenarios: SavedScenariosRecord
  session_groups: SessionGroupsRecord
  session_lineages: SessionLineagesRecord
  sheets_workbooks: SheetsWorkbooksRecord
  solver_runs: SolverRunsRecord
  staff: StaffRecord
  staff_applications: StaffApplicationsRecord
  staff_org_categories: StaffOrgCategoriesRecord
  staff_positions: StaffPositionsRecord
  staff_program_areas: StaffProgramAreasRecord
  staff_skills: StaffSkillsRecord
  staff_vehicle_info: StaffVehicleInfoRecord
  subject_notes: SubjectNotesRecord
  sync_runs: SyncRunsRecord
  user_roles: UserRolesRecord
  users: UsersRecord
}

export type CollectionResponses = {
  _authOrigins: AuthoriginsResponse
  _externalAuths: ExternalauthsResponse
  _mfas: MfasResponse
  _otps: OtpsResponse
  _superusers: SuperusersResponse
  admin_audit_log: AdminAuditLogResponse
  aid_application_corrections: AidApplicationCorrectionsResponse
  aid_applications: AidApplicationsResponse
  aid_arrival_curves: AidArrivalCurvesResponse
  aid_attribution_overrides: AidAttributionOverridesResponse
  aid_cancellations: AidCancellationsResponse
  aid_change_log: AidChangeLogResponse
  aid_decisions: AidDecisionsResponse
  aid_flag_dispositions: AidFlagDispositionsResponse
  aid_form_responses: AidFormResponsesResponse
  aid_fund_terms: AidFundTermsResponse
  aid_google_forms: AidGoogleFormsResponse
  aid_grant_placements: AidGrantPlacementsResponse
  aid_grantors: AidGrantorsResponse
  aid_grants: AidGrantsResponse
  aid_hold_events: AidHoldEventsResponse
  aid_household_links: AidHouseholdLinksResponse
  aid_intake_gap_reviews: AidIntakeGapReviewsResponse
  aid_payer_shares: AidPayerSharesResponse
  aid_postings: AidPostingsResponse
  aid_raised_holds: AidRaisedHoldsResponse
  aid_registration_ask_history: AidRegistrationAskHistoryResponse
  aid_report_definitions: AidReportDefinitionsResponse
  aid_reported_history: AidReportedHistoryResponse
  aid_reported_recipients: AidReportedRecipientsResponse
  aid_request_additions: AidRequestAdditionsResponse
  aid_requests: AidRequestsResponse
  aid_rules: AidRulesResponse
  aid_scenario_options: AidScenarioOptionsResponse
  aid_scenario_snapshots: AidScenarioSnapshotsResponse
  aid_scenario_trail: AidScenarioTrailResponse
  aid_session_capacity: AidSessionCapacityResponse
  aid_sources: AidSourcesResponse
  attendee_status_history: AttendeeStatusHistoryResponse
  attendees: AttendeesResponse
  bunk_assignments: BunkAssignmentsResponse
  bunk_assignments_draft: BunkAssignmentsDraftResponse
  bunk_plans: BunkPlansResponse
  bunk_request_sources: BunkRequestSourcesResponse
  bunk_requests: BunkRequestsResponse
  bunks: BunksResponse
  camp_sessions: CampSessionsResponse
  camper_dietary: CamperDietaryResponse
  camper_transportation: CamperTransportationResponse
  config: ConfigResponse
  config_sections: ConfigSectionsResponse
  custom_field_defs: CustomFieldDefsResponse
  debug_parse_results: DebugParseResultsResponse
  debug_pipeline_runs: DebugPipelineRunsResponse
  debug_pipeline_summary: DebugPipelineSummaryResponse
  debug_pipeline_traces: DebugPipelineTracesResponse
  divisions: DivisionsResponse
  enrollment_snapshots: EnrollmentSnapshotsResponse
  family_camp_adults: FamilyCampAdultsResponse
  family_camp_medical: FamilyCampMedicalResponse
  family_camp_registrations: FamilyCampRegistrationsResponse
  financial_aid_applications: FinancialAidApplicationsResponse
  financial_categories: FinancialCategoriesResponse
  financial_transactions: FinancialTransactionsResponse
  geo_overrides: GeoOverridesResponse
  household_custom_values: HouseholdCustomValuesResponse
  household_demographics: HouseholdDemographicsResponse
  households: HouseholdsResponse
  jotform_answers: JotformAnswersResponse
  jotform_forms: JotformFormsResponse
  jotform_submissions: JotformSubmissionsResponse
  locked_group_members: LockedGroupMembersResponse
  locked_groups: LockedGroupsResponse
  lodging_areas: LodgingAreasResponse
  lodging_assignment_history: LodgingAssignmentHistoryResponse
  lodging_assignments: LodgingAssignmentsResponse
  lodging_assignments_draft: LodgingAssignmentsDraftResponse
  lodging_availability: LodgingAvailabilityResponse
  lodging_field_mappings: LodgingFieldMappingsResponse
  lodging_friend_group_members: LodgingFriendGroupMembersResponse
  lodging_friend_groups: LodgingFriendGroupsResponse
  lodging_ingest_issues: LodgingIngestIssuesResponse
  lodging_name_meanings: LodgingNameMeaningsResponse
  lodging_session_status: LodgingSessionStatusResponse
  lodging_slot_merges: LodgingSlotMergesResponse
  lodging_unit_aliases: LodgingUnitAliasesResponse
  lodging_units: LodgingUnitsResponse
  lodging_value_history: LodgingValueHistoryResponse
  lodging_write_in_pushes: LodgingWriteInPushesResponse
  lodging_write_ins: LodgingWriteInsResponse
  lodging_write_ins_draft: LodgingWriteInsDraftResponse
  normalized_mappings: NormalizedMappingsResponse
  original_bunk_requests: OriginalBunkRequestsResponse
  payment_methods: PaymentMethodsResponse
  permission_descriptions: PermissionDescriptionsResponse
  person_custom_values: PersonCustomValuesResponse
  person_tag_defs: PersonTagDefsResponse
  persons: PersonsResponse
  quest_registrations: QuestRegistrationsResponse
  roles: RolesResponse
  saved_scenarios: SavedScenariosResponse
  session_groups: SessionGroupsResponse
  session_lineages: SessionLineagesResponse
  sheets_workbooks: SheetsWorkbooksResponse
  solver_runs: SolverRunsResponse
  staff: StaffResponse
  staff_applications: StaffApplicationsResponse
  staff_org_categories: StaffOrgCategoriesResponse
  staff_positions: StaffPositionsResponse
  staff_program_areas: StaffProgramAreasResponse
  staff_skills: StaffSkillsResponse
  staff_vehicle_info: StaffVehicleInfoResponse
  subject_notes: SubjectNotesResponse
  sync_runs: SyncRunsResponse
  user_roles: UserRolesResponse
  users: UsersResponse
}

// Utility types for create/update operations

type ProcessCreateAndUpdateFields<T> = Omit<
  {
    // Omit AutoDate fields
    [
      K in keyof T as Extract<T[K], IsoAutoDateString> extends never ? K : never // Convert FileNameString to File
    ]: T[K] extends infer U
      ? U extends FileNameString | FileNameString[]
        ? U extends any[]
          ? File[]
          : File
        : U
      : never
  },
  'id'
>

// Create type for Auth collections
export type CreateAuth<T> = {
  id?: RecordIdString
  email: string
  emailVisibility?: boolean
  password: string
  passwordConfirm: string
  verified?: boolean
} & ProcessCreateAndUpdateFields<T>

// Create type for Base collections
export type CreateBase<T> = {
  id?: RecordIdString
} & ProcessCreateAndUpdateFields<T>

// Update type for Auth collections
export type UpdateAuth<T> = Partial<
  Omit<ProcessCreateAndUpdateFields<T>, keyof AuthSystemFields>
> & {
  email?: string
  emailVisibility?: boolean
  oldPassword?: string
  password?: string
  passwordConfirm?: string
  verified?: boolean
}

// Update type for Base collections
export type UpdateBase<T> = Partial<Omit<ProcessCreateAndUpdateFields<T>, keyof BaseSystemFields>>

// Get the correct create type for any collection
export type Create<T extends keyof CollectionResponses> =
  CollectionResponses[T] extends AuthSystemFields
    ? CreateAuth<CollectionRecords[T]>
    : CreateBase<CollectionRecords[T]>

// Get the correct update type for any collection
export type Update<T extends keyof CollectionResponses> =
  CollectionResponses[T] extends AuthSystemFields
    ? UpdateAuth<CollectionRecords[T]>
    : UpdateBase<CollectionRecords[T]>

// Type for usage with type asserted PocketBase instance
// https://github.com/pocketbase/js-sdk#specify-typescript-definitions

export type TypedPocketBase = {
  collection<T extends keyof CollectionResponses>(
    idOrName: T
  ): RecordService<CollectionResponses[T]>
} & PocketBase
