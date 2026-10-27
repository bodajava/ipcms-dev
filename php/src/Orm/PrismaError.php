<?php
declare(strict_types=1);

namespace Ipcms\Orm;

/**
 * A data-layer failure carrying the same codes the Node services matched on:
 * P2002 unique constraint, P2003 foreign key, P2025 record not found.
 */
final class PrismaError extends \RuntimeException
{
    /** @param array<string,mixed> $meta */
    public function __construct(
        public readonly string $prismaCode,
        string $message,
        public readonly array $meta = [],
    ) {
        parent::__construct($message);
    }
}
