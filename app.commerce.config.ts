import { defineConfig } from "@adobe/aio-commerce-lib-app/config";

export default defineConfig({
  metadata: {
    id: "customer-welcome-notifier",
    displayName: "Customer Welcome Notifier",
    description: "Notifies an external welcome service with the customer's email and creation timestamp whenever a genuinely new Commerce customer account is created.",
    version: "1.2.0",
    // auto: the post-app-deploy hook applies the upgrade plan; App Management has no control to run a manual plan.
    upgradeMode: "auto",
  },
  eventing: {
    commerce: [{
      provider: {
        label: "Customer Welcome Events",
        description: "Receives committed Commerce customer changes for welcome notifications.",
      },
      events: [{
        name: "observer.customer_save_commit_after",
        label: "Customer Saved",
        description: "After customer creation or update is committed, the handler filters updates.",
        fields: [{ name: "entity_id" }, { name: "email" }, { name: "created_at" }, { name: "updated_at" }],
        runtimeActions: ["customer-notifications/welcome-notifier"],
      }],
    }],
  },
  adminUi: {
    acl: [{
      id: "welcome_history",
      label: "Welcome Delivery History",
    }],
    menu: {
      id: "CustomerWelcomeNotifier::welcome_history",
      label: "Welcome Delivery History",
      description: "Read-only history of welcome notifications per customer.",
      pageTitle: "Welcome Delivery History",
      parentMenu: "customers",
      aclProtected: true,
    },
  },
  businessConfig: {
    schema: [{
      name: "aisenseWebhookCaptureUrl",
      type: "url",
      label: "AiSense Webhook Capture URL",
      description: "Base URL for creating welcome-notification capture sessions.",
      default: "https://aisenseapi.com/services/v1/webhook_capture",
    }],
  },
});
