import { Page, PageHeader } from '@/components/ui/page'
import { Card, CardHeader } from '@/components/ui/card'
import { ThemeToggle } from '@/components/ui/theme-toggle'
import { AutomationStatus } from '@/components/finance/automation-status'
import { PushToggle } from '@/components/finance/push-toggle'
import { WidgetInstallCard } from '@/components/finance/widget-install-card'

export default function Settings() {
  return (
    <Page narrow>
      <PageHeader title="Settings" description="Appearance, devices and scheduled jobs" />
      <Card>
        <div className="mb-2 flex flex-col gap-3 border-b border-border pb-4">
          <div>
            <h2 className="font-semibold">Theme</h2>
            <p className="text-label text-fg-secondary">Saved on this device. Board adds color-coded payments and grouped activity.</p>
          </div>
          <ThemeToggle className="grid w-full grid-cols-2 sm:grid-cols-4 [&_button]:h-11" />
        </div>
        <div className="plan-row">
          <span>Scheduled jobs</span>
          <AutomationStatus />
        </div>
        <div className="plan-row">
          <span>Calendar</span>
          <span>Mexico City · MXN</span>
        </div>
        <p className="mt-3 text-sm text-fg-secondary">
          Use the eye button to hide amounts on this device. Both household members share the plan and Mona
          conversations.
        </p>
      </Card>
      <Card>
        <CardHeader title="Notifications" />
        <PushToggle />
      </Card>
      <WidgetInstallCard />
    </Page>
  )
}
