<?php

namespace App\Support;

use Carbon\Carbon;

/**
 * Pure breakdown computations for the analytics overview (Reports page).
 *
 * Every method here takes plain PHP arrays and a reference date, and
 * returns the exact section shape the frontend expects. No Eloquent, no
 * auth, no database — so the rules are unit-testable without booting
 * the app (see tests/Unit/Analytics/AnalyticsBreakdownsTest.php).
 * The controller (DashboardController::analytics) maps the scoped
 * Eloquent collections to these plain arrays; scoping lives there, not
 * here.
 *
 * Honesty rules baked in:
 * - Employees without a join date are excluded from tenure (they cannot
 *   be placed in a band) and from the average; they are counted in a
 *   "Not recorded" row only when at least one exists.
 * - Gender values that are null/blank go in a "Not specified" bucket.
 *   The Simpson diversity index is computed over recorded genders only.
 * - Hire source (internal vs external) is NOT computed: no employee or
 *   recruitment record carries a source, so inventing a split would be
 *   fabrication. internalVsExternal is always 0/0; the frontend says so.
 * - Case durations use created_at -> updated_at for completed cases:
 *   there is no completed_at column on the case tables, so updated_at
 *   is the closest available proxy for "when the case finished".
 * - Retention/turnover are computed from completed offboarding cases
 *   over the in-scope headcount (same completed-case count as
 *   workforce.departures).
 * - The leave monthly trend counts APPROVED requests only (days and
 *   requests), matching the approvedDays indicator and the approved
 *   slice of the by-status counts. Months that only have pending or
 *   rejected requests still appear, with 0 days / 0 requests, so the
 *   series sums reconcile with the indicator instead of silently
 *   relabelling unapproved leave as approved.
 * - Department distribution groups by the canonical department name
 *   resolved through the department relation, never by a free-text
 *   label; employees with no resolvable department land in an
 *   "Unassigned" bucket so the rows always sum to the headcount.
 */
class AnalyticsBreakdowns
{
    public const TENURE_BANDS = ['<1 year', '1–3 years', '3–5 years', '5+ years'];

    /**
     * Hires breakdown from join dates (all history for cumulative, the
     * selected period for annual). Returns:
     * ['cumulative' => [['year' => '2019', 'total' => 1], ...],
     *  'annual' => [['year' => '2026', 'total' => 0], ...],
     *  'internalVsExternal' => ['internal' => 0, 'external' => 0]]
     * Cumulative runs from the first hire year through the reference
     * year (plateau years keep the running total). Annual covers every
     * year in [$from, $to], zero-filled.
     */
    public static function hires(array $joinedDates, string $from, string $to, string $asOf): array
    {
        $byYear = [];
        foreach ($joinedDates as $date) {
            $year = self::yearOf($date);
            if ($year === null) {
                continue;
            }
            $byYear[$year] = ($byYear[$year] ?? 0) + 1;
        }

        $cumulative = [];
        if ($byYear !== []) {
            $running = 0;
            $endYear = (int) Carbon::parse($asOf)->format('Y');
            for ($year = min(array_keys($byYear)); $year <= $endYear; $year++) {
                $running += $byYear[$year] ?? 0;
                $cumulative[] = ['year' => (string) $year, 'total' => $running];
            }
        }

        $annual = [];
        $fromYear = (int) Carbon::parse($from)->format('Y');
        $toYear = (int) Carbon::parse($to)->format('Y');
        for ($year = $fromYear; $year <= $toYear; $year++) {
            $annual[] = ['year' => (string) $year, 'total' => $byYear[$year] ?? 0];
        }

        return [
            'cumulative' => $cumulative,
            'annual' => $annual,
            // No source is recorded anywhere (employees, candidates,
            // job applications) — a split would be invented.
            'internalVsExternal' => ['internal' => 0, 'external' => 0],
        ];
    }

    /**
     * Tenure bands + average months since the join date, as of $asOf.
     * Returns ['distribution' => [['label' => '<1 year', 'value' => 0], ...],
     *          'averageMonths' => 60.7|null].
     * Bands use whole years of service. Employees without a join date
     * are excluded from the bands and the average; when any exist they
     * appear as a trailing "Not recorded" row.
     */
    public static function tenure(array $joinedDates, string $asOf): array
    {
        $asOfDate = Carbon::parse($asOf);
        $bands = [0, 0, 0, 0];
        $months = [];
        $unknown = 0;

        foreach ($joinedDates as $date) {
            $joined = self::parseDate($date);
            if ($joined === null) {
                $unknown++;
                continue;
            }
            // A join date after the reference date means "just joined":
            // Carbon's diffs are absolute, so clamp instead of crediting
            // phantom years of service.
            if ($joined->gt($asOfDate)) {
                $bands[0]++;
                $months[] = 0;
                continue;
            }
            $years = $joined->diffInYears($asOfDate);
            $bands[$years < 1 ? 0 : ($years < 3 ? 1 : ($years < 5 ? 2 : 3))]++;
            $months[] = $joined->diffInMonths($asOfDate);
        }

        $distribution = [];
        foreach (self::TENURE_BANDS as $i => $label) {
            $distribution[] = ['label' => $label, 'value' => $bands[$i]];
        }
        if ($unknown > 0) {
            $distribution[] = ['label' => 'Not recorded', 'value' => $unknown];
        }

        return [
            'distribution' => $distribution,
            'averageMonths' => $months !== []
                ? round(array_sum($months) / count($months), 1)
                : null,
        ];
    }

    /**
     * Gender breakdown from recorded gender strings.
     * Returns ['distribution' => [['label' => 'Female', 'value' => 2], ...],
     *          'diversityIndex' => 0.444|null].
     * Blank/null values go in a "Not specified" bucket. The Simpson
     * diversity index (1 - sum(p^2)) is computed over recorded genders
     * only; null when no gender is recorded at all.
     */
    public static function gender(array $genders): array
    {
        $counts = [];
        $recorded = 0;
        foreach ($genders as $gender) {
            $label = is_string($gender) && trim($gender) !== '' ? trim($gender) : 'Not specified';
            $counts[$label] = ($counts[$label] ?? 0) + 1;
            if ($label !== 'Not specified') {
                $recorded++;
            }
        }
        arsort($counts);
        $distribution = [];
        foreach ($counts as $label => $value) {
            $distribution[] = ['label' => $label, 'value' => $value];
        }

        $index = null;
        if ($recorded > 0) {
            $sumSquares = 0.0;
            foreach ($counts as $label => $value) {
                if ($label === 'Not specified') {
                    continue;
                }
                $p = $value / $recorded;
                $sumSquares += $p * $p;
            }
            $index = round(1 - $sumSquares, 3);
        }

        return ['distribution' => $distribution, 'diversityIndex' => $index];
    }

    /**
     * Approved leave days + approved request count by start month.
     * Leave rows are plain arrays with 'status', 'start_date' and
     * 'duration'. Returns:
     * [['month' => '2026-11', 'days' => 2.0, 'requests' => 1], ...]
     * sorted by month. Only status 'approved' contributes to days and
     * requests; a month whose requests are all pending/rejected is
     * kept as a 0/0 point. Rows without a parseable start date are
     * skipped (they cannot be placed in a month).
     */
    public static function leaveMonthlyTrend(array $leaves): array
    {
        $byMonth = [];
        foreach ($leaves as $leave) {
            $start = self::parseDate($leave['start_date'] ?? null);
            if ($start === null) {
                continue;
            }
            $month = $start->format('Y-m');
            $byMonth[$month] ??= ['month' => $month, 'days' => 0.0, 'requests' => 0];
            if (($leave['status'] ?? null) === 'approved') {
                $byMonth[$month]['days'] += (float) ($leave['duration'] ?? 0);
                $byMonth[$month]['requests']++;
            }
        }
        ksort($byMonth);

        return array_values($byMonth);
    }

    /**
     * Lifecycle: onboarding/offboarding activity + retention/turnover.
     * Cases are plain arrays with 'status', 'created_at', 'updated_at'
     * (date strings). Returns:
     * ['onboarding' => ['active' => n, 'completed' => n, 'avgDays' => 19.0|null],
     *  'offboarding' => [...same shape...],
     *  'retention' => ['rate' => 83.3|null, 'turnover' => 16.7|null]]
     * avgDays is the mean created_at -> updated_at span of completed
     * cases (updated_at is the closest available proxy for completion —
     * the case tables have no completed_at column). Turnover is
     * completed offboardings / headcount; retention is 100 - turnover.
     */
    public static function lifecycle(array $onboardingCases, array $offboardingCases, int $headcount): array
    {
        $summarize = static function (array $cases): array {
            $active = 0;
            $completed = 0;
            $days = [];
            foreach ($cases as $case) {
                if (($case['status'] ?? null) === 'Completed') {
                    $completed++;
                    $created = self::parseDate($case['created_at'] ?? null);
                    $updated = self::parseDate($case['updated_at'] ?? null);
                    if ($created !== null && $updated !== null) {
                        $days[] = $created->diffInDays($updated);
                    }
                } else {
                    $active++;
                }
            }

            return [
                'active' => $active,
                'completed' => $completed,
                'avgDays' => $days !== [] ? round(array_sum($days) / count($days), 1) : null,
            ];
        };

        $onboarding = $summarize($onboardingCases);
        $offboarding = $summarize($offboardingCases);

        $turnover = null;
        $retention = null;
        if ($headcount > 0) {
            $turnover = round($offboarding['completed'] / $headcount * 100, 1);
            $retention = round(100 - $turnover, 1);
        }

        return [
            'onboarding' => $onboarding,
            'offboarding' => $offboarding,
            'retention' => ['rate' => $retention, 'turnover' => $turnover],
        ];
    }

    /**
     * Operations: document totals + workflow activity.
     * Documents are plain arrays with 'status' and 'expiry_date'
     * (Y-m-d or null). Returns:
     * ['documents' => ['total' => n, 'pending' => n, 'expired' => n],
     *  'compliance' => ['rate' => 33.3|null],
     *  'automation' => ['workflows' => n, 'automationRate' => null]]
     * Expired = expiry_date before $asOf. Compliance = share of
     * documents that are neither pending nor expired (reviewed and
     * still valid); null when there are no documents. The automation
     * rate is not tracked anywhere, so it stays null (the frontend
     * says so) rather than inventing a percentage.
     */
    public static function operations(array $documents, string $asOf, int $workflowCount): array
    {
        $asOfDate = Carbon::parse($asOf);
        $total = count($documents);
        $pending = 0;
        $expired = 0;
        $compliant = 0;
        foreach ($documents as $doc) {
            $isPending = ($doc['status'] ?? null) === 'pending';
            if ($isPending) {
                $pending++;
            }
            $expiry = self::parseDate($doc['expiry_date'] ?? null);
            $isExpired = $expiry !== null && $expiry->lt($asOfDate);
            if ($isExpired) {
                $expired++;
            }
            // Reviewed (not pending) and still valid (no expiry, or
            // expiry not passed). A document can be both pending and
            // expired, so compliance is counted directly, not derived
            // by subtraction.
            if (! $isPending && ! $isExpired) {
                $compliant++;
            }
        }

        $rate = $total > 0 ? round($compliant / $total * 100, 1) : null;

        return [
            'documents' => ['total' => $total, 'pending' => $pending, 'expired' => $expired],
            'compliance' => ['rate' => $rate],
            'automation' => ['workflows' => $workflowCount, 'automationRate' => null],
        ];
    }

    /**
     * Headcount by department from the employees' department names.
     * The controller resolves department_id -> departments.name via
     * the relation; grouping by anything else (a stored counter, a
     * free-text label) is what produced legacy buckets like
     * Sales/Product/Marketing/Human Resources that are not seeded
     * departments. Null/blank names (no department, or a
     * department_id with no matching department row) go in an
     * "Unassigned" bucket, present only when at least one exists, so
     * the rows always sum to the scoped headcount. Sorted by total
     * descending, then name, for a stable chart order.
     *
     * @param  array<int, string|null>  $departmentNames
     * @return array<int, array{name: string, total: int}>
     */
    public static function departmentDistribution(array $departmentNames): array
    {
        $counts = [];
        foreach ($departmentNames as $name) {
            $key = is_string($name) && trim($name) !== '' ? trim($name) : 'Unassigned';
            $counts[$key] = ($counts[$key] ?? 0) + 1;
        }
        $rows = [];
        foreach ($counts as $name => $total) {
            $rows[] = ['name' => $name, 'total' => $total];
        }
        usort($rows, fn ($a, $b) => [$b['total'], $a['name']] <=> [$a['total'], $b['name']]);

        return $rows;
    }

    private static function parseDate(mixed $value): ?Carbon
    {
        if ($value === null || $value === '') {
            return null;
        }
        if ($value instanceof Carbon) {
            return $value;
        }
        try {
            return Carbon::parse((string) $value);
        } catch (\Throwable) {
            return null;
        }
    }

    private static function yearOf(mixed $value): ?int
    {
        $date = self::parseDate($value);

        return $date === null ? null : (int) $date->format('Y');
    }
}
