<?php
declare(strict_types=1);

use Ipcms\Http\Router;
use Ipcms\Modules;

/**
 * Registers every module's routes, in the order the NestJS AppModule lists its
 * modules (a static path must be registered before a parameterised one).
 */
return static function (Router $r): void {
    Modules\HealthModule::register($r);
    Modules\SetupModule::register($r);
    Modules\NotificationsModule::register($r);
    Modules\PermissionsModule::register($r);
    Modules\AuthModule::register($r);
    Modules\ReferenceDataModule::register($r);
    Modules\BranchesModule::register($r);
    Modules\CustomersModule::register($r);
    Modules\ProjectsModule::register($r);
    Modules\AssetsModule::register($r);
    Modules\TeamsModule::register($r);
    Modules\QualityModule::register($r);
    Modules\QualityAssuranceModule::register($r);
    Modules\StaffModule::register($r);
    Modules\HrModule::register($r);
    Modules\PlanningModule::register($r);
    Modules\ExpensesModule::register($r);
    Modules\SearchModule::register($r);
    Modules\ReportsModule::register($r);
    Modules\SitesModule::register($r);
    Modules\MonitoringDevicesModule::register($r);
    Modules\UploadsModule::register($r);
    Modules\InspectionsModule::register($r);
    Modules\ContractsModule::register($r);
    Modules\MarketingModule::register($r);
    Modules\VisitsModule::register($r);
    Modules\CalendarModule::register($r);
    Modules\WorkOrdersModule::register($r);
    Modules\SignaturesModule::register($r);
    Modules\InventoryModule::register($r);
    Modules\StockAlertsModule::register($r);
    Modules\ProcurementModule::register($r);
    Modules\ComplaintsModule::register($r);
    Modules\InvoicesModule::register($r);
    Modules\FinanceModule::register($r);
    Modules\DashboardModule::register($r);
    Modules\QuotesModule::register($r);
};
