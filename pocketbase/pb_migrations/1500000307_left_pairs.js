/// <reference path="../pb_data/types.d.ts" />
/**
 * left_pairs: the pairs of campers staff left as they are in Pre-Check ("Leave both"), although one side asks for
 * them together and the other apart. Such a pair stops asking, in every scenario of that session and season, until a
 * side says something else. No request changes, and Optimize never reads this.
 *
 * Campers and session by CampMinder id, the lower camper id first, so a pair has one row. Never a bunk_requests id:
 * a request gets a new one when its answer is read again.
 *
 * `said` is a code over what both sides said at that moment (`_said` in api/services/opposed_requests.py), not the
 * words themselves: a family's words stay in the tables that already hold them. `updated` is when the pair was left.
 *
 * Read with bunking.manage. Written only by FastAPI, as the service superuser, so `left_by` is always the signed-in
 * person (as subject_notes, 1500000284).
 */

const BUNKING_MANAGE =
  '@request.auth.is_admin = true || @request.auth.cached_permissions ~ "bunking.manage"';

migrate(
  (app) => {
    app.save(
      new Collection({
        type: 'base',
        // LITERAL, not a constant: scripts/dev/verify-migration-history.sh reads it.
        name: 'left_pairs',
        listRule: BUNKING_MANAGE,
        viewRule: BUNKING_MANAGE,
        createRule: null,
        updateRule: null,
        deleteRule: null,
        fields: [
          // The BOARD's session: an all-gender camper's pair stands under the main session it is shown on.
          { type: 'number', name: 'session_cm_id', required: true, presentable: false, min: 1, max: null, onlyInt: true },
          { type: 'number', name: 'year', required: true, presentable: false, min: 2000, max: 2100, onlyInt: true },
          { type: 'number', name: 'low_person_cm_id', required: true, presentable: false, min: 1, max: null, onlyInt: true },
          { type: 'number', name: 'high_person_cm_id', required: true, presentable: false, min: 1, max: null, onlyInt: true },
          { type: 'text', name: 'said', required: true, presentable: false, min: 0, max: 64, pattern: '' },
          // Display only.
          { type: 'text', name: 'left_by', required: false, presentable: false, min: 0, max: 200, pattern: '' },
          { type: 'autodate', name: 'created', required: false, presentable: false, onCreate: true, onUpdate: false },
          { type: 'autodate', name: 'updated', required: false, presentable: false, onCreate: true, onUpdate: true },
        ],
        indexes: [
          // Two staff pressing at once give one row. It also serves the board's read, session and year.
          'CREATE UNIQUE INDEX `idx_left_pairs_unique` ON `left_pairs` (`session_cm_id`, `year`, `low_person_cm_id`, `high_person_cm_id`)',
        ],
      })
    );
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId('left_pairs'));
  }
);
