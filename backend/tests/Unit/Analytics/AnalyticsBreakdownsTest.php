<?php

namespace Tests\Unit\Analytics;

use App\Support\AnalyticsBreakdowns;
use PHPUnit\Framework\TestCase;

/**
 * Breakdown rules for the analytics overview (Reports page).
 * Pure functions — no app boot, no database. Every expected figure
 * below is hand-computed from the seeded demo data (6 employees) or
 * from the small fixtures in each test.
 *
 * Seed reference (as of 2026-11-25):
 * - joined_at: Omar 2019-09-01, Karim 2020-06-15, Nadia 2021-03-01,
 *   Maya 2022-01-10, Ahmed 2023-05-02, Saad 2024-02-01
 * - gender: Female x2 (Nadia, Maya), Male x4
 * - whole months of service: 86 + 77 + 68 + 58 + 42 + 33 = 364,
 *   average 364 / 6 = 60.7
 * - whole years of service: 7, 6, 5, 4, 3, 2 -> bands
 *   <1y: 0, 1-3y: 1 (Saad), 3-5y: 2 (Maya, Ahmed), 5y+: 3
 * - Simpson diversity index over recorded genders:
 *   1 - ((2/6)^2 + (4/6)^2) = 1 - 0.5556 = 0.444
 */
final class AnalyticsBreakdownsTest extends TestCase
{
    private const SEED_JOINED = [
        '2021-03-01', '2020-06-15', '2022-01-10',
        '2019-09-01', '2023-05-02', '2024-02-01',
    ];

    private const SEED_GENDERS = ['Female', 'Male', 'Female', 'Male', 'Male', 'Male'];

    public function test_hires_cumulative_runs_from_first_hire_year_through_reference_year(): void
    {
        $result = AnalyticsBreakdowns::hires(self::SEED_JOINED, '2026-01-01', '2026-11-25', '2026-11-25');

        $this->assertSame([
            ['year' => '2019', 'total' => 1],
            ['year' => '2020', 'total' => 2],
            ['year' => '2021', 'total' => 3],
            ['year' => '2022', 'total' => 4],
            ['year' => '2023', 'total' => 5],
            ['year' => '2024', 'total' => 6],
            ['year' => '2025', 'total' => 6],
            ['year' => '2026', 'total' => 6],
        ], $result['cumulative']);
    }

    public function test_hires_annual_covers_every_year_in_period_zero_filled(): void
    {
        $result = AnalyticsBreakdowns::hires(self::SEED_JOINED, '2026-01-01', '2026-11-25', '2026-11-25');

        $this->assertSame([['year' => '2026', 'total' => 0]], $result['annual']);

        $multi = AnalyticsBreakdowns::hires(self::SEED_JOINED, '2023-01-01', '2024-12-31', '2026-11-25');
        $this->assertSame([
            ['year' => '2023', 'total' => 1],
            ['year' => '2024', 'total' => 1],
        ], $multi['annual']);
    }

    public function test_hires_internal_vs_external_is_never_invented(): void
    {
        $result = AnalyticsBreakdowns::hires(self::SEED_JOINED, '2026-01-01', '2026-11-25', '2026-11-25');

        // No employee or recruitment record carries a hire source.
        $this->assertSame(['internal' => 0, 'external' => 0], $result['internalVsExternal']);
    }

    public function test_hires_with_no_join_dates_returns_empty_series(): void
    {
        $result = AnalyticsBreakdowns::hires([null, ''], '2026-01-01', '2026-11-25', '2026-11-25');

        $this->assertSame([], $result['cumulative']);
        $this->assertSame([['year' => '2026', 'total' => 0]], $result['annual']);
    }

    public function test_tenure_bands_and_average_months_from_seed_data(): void
    {
        $result = AnalyticsBreakdowns::tenure(self::SEED_JOINED, '2026-11-25');

        $this->assertSame([
            ['label' => '<1 year', 'value' => 0],
            ['label' => '1–3 years', 'value' => 1],
            ['label' => '3–5 years', 'value' => 2],
            ['label' => '5+ years', 'value' => 3],
        ], $result['distribution']);
        $this->assertSame(60.7, $result['averageMonths']);
    }

    public function test_tenure_unknown_join_dates_are_reported_not_silently_dropped(): void
    {
        $result = AnalyticsBreakdowns::tenure([...self::SEED_JOINED, null, ''], '2026-11-25');

        $this->assertSame(['label' => 'Not recorded', 'value' => 2], $result['distribution'][4]);
        // The average still only covers employees with a join date.
        $this->assertSame(60.7, $result['averageMonths']);
    }

    public function test_tenure_future_join_date_counts_as_just_joined(): void
    {
        $result = AnalyticsBreakdowns::tenure(['2027-06-01'], '2026-11-25');

        $this->assertSame(1, $result['distribution'][0]['value']);
        $this->assertSame(0.0, $result['averageMonths']);
    }

    public function test_gender_distribution_and_simpson_index_from_seed_data(): void
    {
        $result = AnalyticsBreakdowns::gender(self::SEED_GENDERS);

        $this->assertSame([
            ['label' => 'Male', 'value' => 4],
            ['label' => 'Female', 'value' => 2],
        ], $result['distribution']);
        $this->assertSame(0.444, $result['diversityIndex']);
    }

    public function test_gender_blank_values_become_not_specified_and_are_excluded_from_the_index(): void
    {
        $result = AnalyticsBreakdowns::gender(['Female', null, '', '  ']);

        $this->assertSame([
            ['label' => 'Not specified', 'value' => 3],
            ['label' => 'Female', 'value' => 1],
        ], $result['distribution']);
        // A single recorded gender: 1 - 1^2 = 0.
        $this->assertSame(0.0, $result['diversityIndex']);
    }

    public function test_gender_index_is_null_when_nothing_is_recorded(): void
    {
        $result = AnalyticsBreakdowns::gender([null, '']);

        $this->assertSame([['label' => 'Not specified', 'value' => 2]], $result['distribution']);
        $this->assertNull($result['diversityIndex']);
    }

    public function test_lifecycle_activity_durations_and_retention(): void
    {
        $onboarding = [
            ['status' => 'On track', 'created_at' => '2026-11-01', 'updated_at' => '2026-11-10'],
            ['status' => 'Completed', 'created_at' => '2026-10-01', 'updated_at' => '2026-10-20'],
        ];
        $offboarding = [
            ['status' => 'Completed', 'created_at' => '2026-09-01', 'updated_at' => '2026-09-15'],
        ];

        $result = AnalyticsBreakdowns::lifecycle($onboarding, $offboarding, 6);

        $this->assertSame(['active' => 1, 'completed' => 1, 'avgDays' => 19.0], $result['onboarding']);
        $this->assertSame(['active' => 0, 'completed' => 1, 'avgDays' => 14.0], $result['offboarding']);
        // Turnover 1/6 = 16.7%, retention 100 - 16.7 = 83.3%.
        $this->assertSame(16.7, $result['retention']['turnover']);
        $this->assertSame(83.3, $result['retention']['rate']);
    }

    public function test_lifecycle_empty_cases_yield_null_averages_and_rates(): void
    {
        $result = AnalyticsBreakdowns::lifecycle([], [], 0);

        $this->assertSame(['active' => 0, 'completed' => 0, 'avgDays' => null], $result['onboarding']);
        $this->assertSame(['active' => 0, 'completed' => 0, 'avgDays' => null], $result['offboarding']);
        $this->assertNull($result['retention']['rate']);
        $this->assertNull($result['retention']['turnover']);
    }

    public function test_operations_document_totals_compliance_and_workflows(): void
    {
        $documents = [
            ['status' => 'pending', 'expiry_date' => null],
            ['status' => 'approved', 'expiry_date' => '2026-01-01'],
            ['status' => 'approved', 'expiry_date' => '2027-01-01'],
        ];

        $result = AnalyticsBreakdowns::operations($documents, '2026-11-25', 5);

        $this->assertSame(['total' => 3, 'pending' => 1, 'expired' => 1], $result['documents']);
        // Only the approved document with a future expiry is compliant: 1/3.
        $this->assertSame(33.3, $result['compliance']['rate']);
        $this->assertSame(5, $result['automation']['workflows']);
        // The automation rate is not tracked anywhere — never invented.
        $this->assertNull($result['automation']['automationRate']);
    }

    public function test_operations_empty_documents_yield_null_compliance(): void
    {
        $result = AnalyticsBreakdowns::operations([], '2026-11-25', 0);

        $this->assertSame(['total' => 0, 'pending' => 0, 'expired' => 0], $result['documents']);
        $this->assertNull($result['compliance']['rate']);
    }

    public function test_leave_monthly_trend_pending_only_month_is_zero_not_approved_days(): void
    {
        // Live regression (14 Dec 2026): one 2-day request starting
        // 2026-11-24, still pending. The chart showed "approved
        // days 2" while the approved-days indicator said 0.
        $result = AnalyticsBreakdowns::leaveMonthlyTrend([
            ['status' => 'pending', 'start_date' => '2026-11-24', 'duration' => 2],
        ]);

        $this->assertSame([
            ['month' => '2026-11', 'days' => 0.0, 'requests' => 0],
        ], $result);
    }

    public function test_leave_monthly_trend_counts_approved_only_and_reconciles(): void
    {
        // Hand-computed: Oct approved 1.5d x1 (pending 10d ignored);
        // Nov approved 2d + 0.5d x2 (rejected 5d ignored). Series
        // sums: days 1.5 + 2.5 = 4.0 approved days, requests 1 + 2
        // = 3 approved requests — the same basis as the approvedDays
        // indicator and the by-status approved count.
        $result = AnalyticsBreakdowns::leaveMonthlyTrend([
            ['status' => 'approved', 'start_date' => '2026-11-24', 'duration' => 2],
            ['status' => 'pending', 'start_date' => '2026-10-05', 'duration' => 10],
            ['status' => 'approved', 'start_date' => '2026-10-12', 'duration' => 1.5],
            ['status' => 'rejected', 'start_date' => '2026-11-02', 'duration' => 5],
            ['status' => 'approved', 'start_date' => '2026-11-27', 'duration' => 0.5],
        ]);

        $this->assertSame([
            ['month' => '2026-10', 'days' => 1.5, 'requests' => 1],
            ['month' => '2026-11', 'days' => 2.5, 'requests' => 2],
        ], $result);
        $this->assertSame(4.0, array_sum(array_column($result, 'days')));
        $this->assertSame(3, array_sum(array_column($result, 'requests')));
    }

    public function test_leave_monthly_trend_empty_and_unparseable_rows(): void
    {
        $this->assertSame([], AnalyticsBreakdowns::leaveMonthlyTrend([]));
        $this->assertSame([], AnalyticsBreakdowns::leaveMonthlyTrend([
            ['status' => 'approved', 'start_date' => null, 'duration' => 3],
            ['status' => 'approved', 'start_date' => '', 'duration' => 3],
        ]));
    }

    public function test_department_distribution_matches_seeded_headcount(): void
    {
        // Seeded demo company: Engineering 16, Operations 11,
        // Commercial 10, Finance 7, People & Culture 6 = 50.
        $names = array_merge(
            array_fill(0, 16, 'Engineering'),
            array_fill(0, 11, 'Operations'),
            array_fill(0, 10, 'Commercial'),
            array_fill(0, 7, 'Finance'),
            array_fill(0, 6, 'People & Culture'),
        );

        $result = AnalyticsBreakdowns::departmentDistribution($names);

        $this->assertSame([
            ['name' => 'Engineering', 'total' => 16],
            ['name' => 'Operations', 'total' => 11],
            ['name' => 'Commercial', 'total' => 10],
            ['name' => 'Finance', 'total' => 7],
            ['name' => 'People & Culture', 'total' => 6],
        ], $result);
        $this->assertSame(50, array_sum(array_column($result, 'total')));
    }

    public function test_department_distribution_unassigned_bucket_keeps_sum(): void
    {
        // No department / unresolvable department_id arrives as
        // null or blank; those employees must not vanish from the
        // chart or the rows stop summing to the headcount.
        $result = AnalyticsBreakdowns::departmentDistribution([
            'Engineering', 'Engineering', null, '', '  ', 'Finance',
        ]);

        $this->assertSame([
            ['name' => 'Unassigned', 'total' => 3],
            ['name' => 'Engineering', 'total' => 2],
            ['name' => 'Finance', 'total' => 1],
        ], $result);
        $this->assertSame(6, array_sum(array_column($result, 'total')));
    }

    public function test_department_distribution_empty_input(): void
    {
        $this->assertSame([], AnalyticsBreakdowns::departmentDistribution([]));
    }
}
