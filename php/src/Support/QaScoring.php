<?php
declare(strict_types=1);

namespace Ipcms\Support;

use Ipcms\Http\HttpException;

/**
 * quality-assurance/qa-scoring.ts and quality/checklist-answers.ts: how an
 * audit is graded, when a non-conformance may close, and the "every item
 * answered once" rule shared with the supervisor's job checklist.
 */
final class QaScoring
{
    private const BLOCKER_TEXT = [
        'ROOT_CAUSE' => 'record the root cause',
        'NEEDS_CORRECTIVE' => 'add a corrective or preventive action',
        'UNVERIFIED_ACTIONS' => 'every action must be verified or cancelled',
        'NONE_VERIFIED' => 'at least one action must be verified effective',
    ];

    /**
     * Score = weight passed / weight answered PASS or FAIL x 100, to 2 dp. N/A drops out of both sides.
     *
     * @param list<array{id:string,weight:int,isCritical:bool}> $items
     * @param list<array{itemId:string,result:string}> $answers
     * @return array{score:int|float,criticalFailures:int,failures:int}
     */
    public static function scoreAudit(array $items, array $answers): array
    {
        $byId = [];
        foreach ($items as $i) $byId[$i['id']] = $i;
        $passed = 0;
        $counted = 0;
        $criticalFailures = 0;
        $failures = 0;
        foreach ($answers as $a) {
            $item = $byId[$a['itemId']] ?? null;
            if ($item === null || $a['result'] === 'NOT_APPLICABLE') continue;
            $w = max(1, (int)$item['weight']);
            $counted += $w;
            if ($a['result'] === 'PASS') {
                $passed += $w;
            } else {
                $failures++;
                if ($item['isCritical']) $criticalFailures++;
            }
        }
        if ($counted === 0) throw HttpException::badRequest('Every item is not applicable, so there is nothing to score');
        $score = floor(($passed / $counted) * 10000 + 0.5) / 100;
        return ['score' => ReportWindow::num($score), 'criticalFailures' => $criticalFailures, 'failures' => $failures];
    }

    public static function outcomeFor(int|float $score, int $passMark, int $criticalFailures, int $failures): string
    {
        if ($criticalFailures > 0 || $score < $passMark) return 'FAIL';
        if ($failures > 0) return 'CONDITIONAL';
        return 'PASS';
    }

    /**
     * @param array{rootCause:?string} $ncr
     * @param list<array{kind:string,status:string}> $actions
     * @return list<string>
     */
    public static function ncrCloseBlockers(array $ncr, array $actions): array
    {
        $reasons = [];
        if (!$ncr['rootCause'] || mb_strlen(self::jsTrim($ncr['rootCause'])) < 5) $reasons[] = 'ROOT_CAUSE';
        $live = array_values(array_filter($actions, fn ($a) => $a['status'] !== 'CANCELLED'));
        $hasFix = false;
        $unverified = false;
        $verified = false;
        foreach ($live as $a) {
            if ($a['kind'] === 'CORRECTIVE' || $a['kind'] === 'PREVENTIVE') $hasFix = true;
            if ($a['status'] !== 'VERIFIED') $unverified = true;
            else $verified = true;
        }
        if (!$hasFix) $reasons[] = 'NEEDS_CORRECTIVE';
        if ($unverified) $reasons[] = 'UNVERIFIED_ACTIONS';
        if (!$verified) $reasons[] = 'NONE_VERIFIED';
        return $reasons;
    }

    public static function assertNcrClosable(array $ncr, array $actions): void
    {
        $reasons = self::ncrCloseBlockers($ncr, $actions);
        if ($reasons) {
            throw HttpException::badRequest('This non-conformance cannot be closed yet: ' . implode('; ', array_map(fn ($r) => self::BLOCKER_TEXT[$r], $reasons)));
        }
    }

    /**
     * Every item answered once, and nothing that is not on the checklist.
     *
     * @param list<array{id:string}> $items
     * @param list<array{itemId:string}> $answers
     */
    public static function assertAllAnswered(array $items, array $answers): void
    {
        $itemIds = [];
        foreach ($items as $i) $itemIds[$i['id']] = true;
        foreach ($answers as $a) {
            if (!isset($itemIds[$a['itemId']])) throw HttpException::badRequest('An answer refers to an item that is not on this checklist');
        }
        $seen = [];
        foreach ($answers as $a) {
            if (isset($seen[$a['itemId']])) throw HttpException::badRequest('An item was answered twice');
            $seen[$a['itemId']] = true;
        }
        $missing = 0;
        foreach ($items as $i) if (!isset($seen[$i['id']])) $missing++;
        if ($missing > 0) throw HttpException::badRequest("Answer every item before submitting — $missing still unanswered");
    }

    /** String.prototype.trim: whitespace and line terminators, Unicode-aware. */
    public static function jsTrim(string $s): string
    {
        return preg_replace('/^[\s\x{00A0}\x{FEFF}\p{Zs}]+|[\s\x{00A0}\x{FEFF}\p{Zs}]+$/u', '', $s) ?? $s;
    }
}
