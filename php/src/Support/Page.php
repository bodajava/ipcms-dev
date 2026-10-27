<?php
declare(strict_types=1);

namespace Ipcms\Support;

/** PaginationDto: page/pageSize/q from the query string, and the {items,total,...} envelope. */
final class Page
{
    /** Validator rules to merge into a list endpoint's query rules. */
    public const RULES = [
        'page' => 'opt|int|min:1',
        'pageSize' => 'opt|int|min:1|max:100',
        'q' => 'opt|string',
    ];

    public function __construct(public int $page = 1, public int $pageSize = 25, public ?string $q = null)
    {
    }

    /** @param array<string,mixed> $query */
    public static function from(array $query): self
    {
        $q = isset($query['q']) && $query['q'] !== '' ? (string)$query['q'] : null;
        return new self((int)($query['page'] ?? 1), (int)($query['pageSize'] ?? 25), $q);
    }

    public function skip(): int
    {
        return ($this->page - 1) * $this->pageSize;
    }

    /** @return array{items:list<mixed>,total:int,page:int,pageSize:int,totalPages:int} */
    public function envelope(array $items, int $total): array
    {
        return [
            'items' => array_values($items),
            'total' => $total,
            'page' => $this->page,
            'pageSize' => $this->pageSize,
            'totalPages' => max(1, (int)ceil($total / $this->pageSize)),
        ];
    }
}
