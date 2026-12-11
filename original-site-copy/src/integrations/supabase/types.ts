export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      allowed_emails: {
        Row: {
          created_at: string
          email: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
        }
        Update: {
          created_at?: string
          email?: string
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          auto_generate_invoices: boolean
          booking_template: string
          business_name: string
          business_phone: string
          id: number
          invoice_footer: string
          paid_template: string
          payment_numbers: string
          payment_template: string
          updated_at: string
          whatsapp_auto_booking: boolean
          whatsapp_auto_paid: boolean
          whatsapp_direct: boolean
          whatsapp_last_attempt_at: string | null
          whatsapp_last_success_at: string | null
          whatsapp_test_number: string
        }
        ComputedFields: never
        Insert: {
          auto_generate_invoices?: boolean
          booking_template?: string
          business_name?: string
          business_phone?: string
          id?: number
          invoice_footer?: string
          paid_template?: string
          payment_numbers?: string
          payment_template?: string
          updated_at?: string
          whatsapp_auto_booking?: boolean
          whatsapp_auto_paid?: boolean
          whatsapp_direct?: boolean
          whatsapp_last_attempt_at?: string | null
          whatsapp_last_success_at?: string | null
          whatsapp_test_number?: string
        }
        Update: {
          auto_generate_invoices?: boolean
          booking_template?: string
          business_name?: string
          business_phone?: string
          id?: number
          invoice_footer?: string
          paid_template?: string
          payment_numbers?: string
          payment_template?: string
          updated_at?: string
          whatsapp_auto_booking?: boolean
          whatsapp_auto_paid?: boolean
          whatsapp_direct?: boolean
          whatsapp_last_attempt_at?: string | null
          whatsapp_last_success_at?: string | null
          whatsapp_test_number?: string
        }
        Relationships: []
      }
      assistant_actions: {
        Row: {
          created_at: string
          error: string | null
          expires_at: string
          id: string
          kind: string
          owner_id: string
          payload: NonNullable<Json>
          preview: NonNullable<Json>
          result: Json | null
          state: string
          tenant_id: string
          thread_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error?: string | null
          expires_at?: string
          id?: string
          kind: string
          owner_id: string
          payload: NonNullable<Json>
          preview: NonNullable<Json>
          result?: Json | null
          state?: string
          tenant_id?: string
          thread_id: string
        }
        Update: {
          created_at?: string
          error?: string | null
          expires_at?: string
          id?: string
          kind?: string
          owner_id?: string
          payload?: NonNullable<Json>
          preview?: NonNullable<Json>
          result?: Json | null
          state?: string
          tenant_id?: string
          thread_id?: string
        }
        Relationships: []
      }
      assistant_recipients: {
        Row: {
          action_id: string
          body: string
          customer_id: string
          customer_name: string
          error: string | null
          id: string
          invoice_ids: string[]
          kind: string
          phone: string
          provider_message_id: string | null
          sent_at: string | null
          state: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          action_id: string
          body: string
          customer_id: string
          customer_name: string
          error?: string | null
          id?: string
          invoice_ids?: string[]
          kind: string
          phone: string
          provider_message_id?: string | null
          sent_at?: string | null
          state?: string
          tenant_id?: string
        }
        Update: {
          action_id?: string
          body?: string
          customer_id?: string
          customer_name?: string
          error?: string | null
          id?: string
          invoice_ids?: string[]
          kind?: string
          phone?: string
          provider_message_id?: string | null
          sent_at?: string | null
          state?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_recipients_action_id_fkey"
            columns: ["action_id"]
            isOneToOne: false
            referencedRelation: "assistant_actions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assistant_recipients_tenant_action_fkey"
            columns: ["tenant_id", "action_id"]
            isOneToOne: false
            referencedRelation: "assistant_actions"
            referencedColumns: ["tenant_id", "id"]
          },
          {
            foreignKeyName: "assistant_recipients_tenant_customer_fkey"
            columns: ["tenant_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["tenant_id", "id"]
          },
        ]
      }
      assistant_settings: {
        Row: {
          encrypted_api_key: string | null
          model: string
          owner_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          encrypted_api_key?: string | null
          model?: string
          owner_id: string
          tenant_id?: string
          updated_at?: string
        }
        Update: {
          encrypted_api_key?: string | null
          model?: string
          owner_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      customers: {
        Row: {
          activated_at: string | null
          archived_at: string | null
          auto_invoice: boolean
          created_at: string
          id: string
          is_vip: boolean
          legacy_id: string | null
          name: string
          notes: string
          previous_status: string | null
          renewal_number: string
          status: string
          tenant_id: string
          updated_at: string
          whatsapp_number: string
        }
        ComputedFields: never
        Insert: {
          activated_at?: string | null
          archived_at?: string | null
          auto_invoice?: boolean
          created_at?: string
          id?: string
          is_vip?: boolean
          legacy_id?: string | null
          name: string
          notes?: string
          previous_status?: string | null
          renewal_number?: string
          status?: string
          tenant_id?: string
          updated_at?: string
          whatsapp_number?: string
        }
        Update: {
          activated_at?: string | null
          archived_at?: string | null
          auto_invoice?: boolean
          created_at?: string
          id?: string
          is_vip?: boolean
          legacy_id?: string | null
          name?: string
          notes?: string
          previous_status?: string | null
          renewal_number?: string
          status?: string
          tenant_id?: string
          updated_at?: string
          whatsapp_number?: string
        }
        Relationships: []
      }
      family_groups: {
        Row: {
          created_at: string
          expiry_date: string | null
          group_number: string
          id: string
          kind: string
          legacy_id: string | null
          name: string
          notes: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expiry_date?: string | null
          group_number: string
          id?: string
          kind?: string
          legacy_id?: string | null
          name?: string
          notes?: string
          tenant_id?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          expiry_date?: string | null
          group_number?: string
          id?: string
          kind?: string
          legacy_id?: string | null
          name?: string
          notes?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      invoice_image_cleanup_queue: {
        Row: {
          created_at: string
          id: string
          path: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          path: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          id?: string
          path?: string
          tenant_id?: string
        }
        Relationships: []
      }
      invoice_skips: {
        Row: {
          billing_period: string
          created_at: string
          subscription_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          billing_period: string
          created_at?: string
          subscription_id: string
          tenant_id?: string
        }
        Update: {
          billing_period?: string
          created_at?: string
          subscription_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_skips_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_skips_tenant_subscription_fkey"
            columns: ["tenant_id", "subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["tenant_id", "id"]
          },
        ]
      }
      invoices: {
        Row: {
          amount: number
          billing_period: string | null
          created_at: string
          customer_id: string
          due_date: string
          id: string
          image_path: string | null
          image_url: string | null
          invoice_date: string
          invoice_number: string
          legacy_id: string | null
          paid_at: string | null
          payment_deadline_at: string | null
          payment_notes: string
          payment_request_sent_at: string | null
          reminder_sent_at: string | null
          status: string
          subscription_id: string | null
          tenant_id: string
          transfer_from: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          billing_period?: string | null
          created_at?: string
          customer_id: string
          due_date?: string
          id?: string
          image_path?: string | null
          image_url?: string | null
          invoice_date?: string
          invoice_number: string
          legacy_id?: string | null
          paid_at?: string | null
          payment_deadline_at?: string | null
          payment_notes?: string
          payment_request_sent_at?: string | null
          reminder_sent_at?: string | null
          status?: string
          subscription_id?: string | null
          tenant_id?: string
          transfer_from?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          billing_period?: string | null
          created_at?: string
          customer_id?: string
          due_date?: string
          id?: string
          image_path?: string | null
          image_url?: string | null
          invoice_date?: string
          invoice_number?: string
          legacy_id?: string | null
          paid_at?: string | null
          payment_deadline_at?: string | null
          payment_notes?: string
          payment_request_sent_at?: string | null
          reminder_sent_at?: string | null
          status?: string
          subscription_id?: string | null
          tenant_id?: string
          transfer_from?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_tenant_customer_fkey"
            columns: ["tenant_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["tenant_id", "id"]
          },
          {
            foreignKeyName: "invoices_tenant_subscription_fkey"
            columns: ["tenant_id", "subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["tenant_id", "id"]
          },
        ]
      }
      merchant_issue_reports: {
        Row: {
          created_at: string
          id: string
          issue_description: string
          issue_location: string
          status: string
          submitted_by: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          issue_description: string
          issue_location: string
          status?: string
          submitted_by: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          id?: string
          issue_description?: string
          issue_location?: string
          status?: string
          submitted_by?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "merchant_issue_reports_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_preferences: {
        Row: {
          category: string
          enabled: boolean
          id: string
          tenant_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category: string
          enabled?: boolean
          id?: string
          tenant_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          category?: string
          enabled?: boolean
          id?: string
          tenant_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_preferences_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      package_history: {
        Row: {
          created_at: string
          customer_id: string
          id: string
          note: string
          package_name: string
          price: number
          size_gb: number
          subscription_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_id: string
          id?: string
          note?: string
          package_name?: string
          price?: number
          size_gb?: number
          subscription_id: string
          tenant_id?: string
        }
        Update: {
          created_at?: string
          customer_id?: string
          id?: string
          note?: string
          package_name?: string
          price?: number
          size_gb?: number
          subscription_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "package_history_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_history_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "package_history_tenant_customer_fkey"
            columns: ["tenant_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["tenant_id", "id"]
          },
          {
            foreignKeyName: "package_history_tenant_subscription_fkey"
            columns: ["tenant_id", "subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["tenant_id", "id"]
          },
        ]
      }
      packages: {
        Row: {
          code: string
          created_at: string
          id: string
          is_active: boolean
          legacy_id: string | null
          name: string
          notes: string
          price: number
          size_gb: number
          tenant_id: string
          type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          code?: string
          created_at?: string
          id?: string
          is_active?: boolean
          legacy_id?: string | null
          name: string
          notes?: string
          price?: number
          size_gb?: number
          tenant_id?: string
          type?: string
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          id?: string
          is_active?: boolean
          legacy_id?: string | null
          name?: string
          notes?: string
          price?: number
          size_gb?: number
          tenant_id?: string
          type?: string
          updated_at?: string
        }
        Relationships: []
      }
      pending_application_push_subscriptions: {
        Row: {
          application_id: string
          auth_secret: string
          created_at: string
          endpoint: string
          expiration_time: number | null
          expires_at: string
          id: string
          p256dh: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          application_id: string
          auth_secret: string
          created_at?: string
          endpoint: string
          expiration_time?: number | null
          expires_at?: string
          id?: string
          p256dh: string
          user_agent?: string | null
        }
        Update: {
          application_id?: string
          auth_secret?: string
          created_at?: string
          endpoint?: string
          expiration_time?: number | null
          expires_at?: string
          id?: string
          p256dh?: string
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pending_application_push_subscriptions_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: true
            referencedRelation: "tenant_applications"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_assistant_settings: {
        Row: {
          encrypted_api_key: string | null
          model: string
          owner_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          encrypted_api_key?: string | null
          model?: string
          owner_id: string
          updated_at?: string
        }
        Update: {
          encrypted_api_key?: string | null
          model?: string
          owner_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      platform_payment_methods: {
        Row: {
          account_number: string
          created_at: string
          id: string
          instructions: string
          is_active: boolean
          method_type: string
          name: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_number?: string
          created_at?: string
          id?: string
          instructions?: string
          is_active?: boolean
          method_type: string
          name: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          account_number?: string
          created_at?: string
          id?: string
          instructions?: string
          is_active?: boolean
          method_type?: string
          name?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      platform_subscription_requests: {
        Row: {
          admin_note: string
          amount: number
          created_at: string
          id: string
          is_bank_transfer: boolean
          merchant_note: string
          payment_method_id: string
          proof_path: string
          request_type: string
          requested_by: string
          requested_customer_limit: number
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          tenant_id: string
          transfer_from: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          admin_note?: string
          amount?: number
          created_at?: string
          id?: string
          is_bank_transfer?: boolean
          merchant_note?: string
          payment_method_id: string
          proof_path: string
          request_type: string
          requested_by: string
          requested_customer_limit: number
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          tenant_id: string
          transfer_from?: string
          updated_at?: string
        }
        Update: {
          admin_note?: string
          amount?: number
          created_at?: string
          id?: string
          is_bank_transfer?: boolean
          merchant_note?: string
          payment_method_id?: string
          proof_path?: string
          request_type?: string
          requested_by?: string
          requested_customer_limit?: number
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          tenant_id?: string
          transfer_from?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_subscription_requests_payment_method_id_fkey"
            columns: ["payment_method_id"]
            isOneToOne: false
            referencedRelation: "platform_payment_methods"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_subscription_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_subscriptions: {
        Row: {
          created_at: string
          customer_limit: number
          ends_at: string | null
          id: string
          starts_at: string | null
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_limit?: number
          ends_at?: string | null
          id?: string
          starts_at?: string | null
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          customer_limit?: number
          ends_at?: string | null
          id?: string
          starts_at?: string | null
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_subscriptions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth_secret: string
          created_at: string
          enabled: boolean
          endpoint: string
          expiration_time: number | null
          id: string
          p256dh: string
          tenant_id: string | null
          updated_at: string
          user_agent: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth_secret: string
          created_at?: string
          enabled?: boolean
          endpoint: string
          expiration_time?: number | null
          id?: string
          p256dh: string
          tenant_id?: string | null
          updated_at?: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          auth_secret?: string
          created_at?: string
          enabled?: boolean
          endpoint?: string
          expiration_time?: number | null
          id?: string
          p256dh?: string
          tenant_id?: string | null
          updated_at?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          activation_date: string | null
          activation_number: string
          created_at: string
          customer_id: string
          family_number: string
          id: string
          imei: string
          label: string
          legacy_id: string | null
          line_number: string
          notes: string
          package_id: string | null
          package_name: string
          package_type: string
          price: number
          renewal_day: number
          size_gb: number
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          activation_date?: string | null
          activation_number?: string
          created_at?: string
          customer_id: string
          family_number?: string
          id?: string
          imei?: string
          label?: string
          legacy_id?: string | null
          line_number?: string
          notes?: string
          package_id?: string | null
          package_name?: string
          package_type?: string
          price?: number
          renewal_day?: number
          size_gb?: number
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Update: {
          activation_date?: string | null
          activation_number?: string
          created_at?: string
          customer_id?: string
          family_number?: string
          id?: string
          imei?: string
          label?: string
          legacy_id?: string | null
          line_number?: string
          notes?: string
          package_id?: string | null
          package_name?: string
          package_type?: string
          price?: number
          renewal_day?: number
          size_gb?: number
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_package_id_fkey"
            columns: ["package_id"]
            isOneToOne: false
            referencedRelation: "packages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_tenant_customer_fkey"
            columns: ["tenant_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["tenant_id", "id"]
          },
          {
            foreignKeyName: "subscriptions_tenant_package_fkey"
            columns: ["tenant_id", "package_id"]
            isOneToOne: false
            referencedRelation: "packages"
            referencedColumns: ["tenant_id", "id"]
          },
        ]
      }
      tenant_applications: {
        Row: {
          business_name: string
          contact_name: string
          created_at: string
          email: string
          id: string
          notes: string
          phone: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          business_name: string
          contact_name: string
          created_at?: string
          email: string
          id?: string
          notes?: string
          phone?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Update: {
          business_name?: string
          contact_name?: string
          created_at?: string
          email?: string
          id?: string
          notes?: string
          phone?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Relationships: []
      }
      tenant_assistant_threads: {
        Row: {
          contents: NonNullable<Json>
          created_at: string
          id: string
          messages: NonNullable<Json>
          owner_id: string
          tenant_id: string
          thread_id: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          contents?: NonNullable<Json>
          created_at?: string
          id?: string
          messages?: NonNullable<Json>
          owner_id: string
          tenant_id: string
          thread_id: string
          title?: string
          updated_at?: string
        }
        Update: {
          contents?: NonNullable<Json>
          created_at?: string
          id?: string
          messages?: NonNullable<Json>
          owner_id?: string
          tenant_id?: string
          thread_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_assistant_threads_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_memberships: {
        Row: {
          created_at: string
          id: string
          role: string
          status: string
          tenant_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: string
          status?: string
          tenant_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: string
          status?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_memberships_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_settings: {
        Row: {
          auto_generate_invoices: boolean
          booking_template: string
          business_name: string
          business_phone: string
          invoice_footer: string
          paid_template: string
          payment_numbers: string
          payment_template: string
          tenant_id: string
          updated_at: string
          whatsapp_auto_booking: boolean
          whatsapp_auto_paid: boolean
          whatsapp_direct: boolean
          whatsapp_last_attempt_at: string | null
          whatsapp_last_success_at: string | null
          whatsapp_test_number: string
        }
        ComputedFields: never
        Insert: {
          auto_generate_invoices?: boolean
          booking_template?: string
          business_name?: string
          business_phone?: string
          invoice_footer?: string
          paid_template?: string
          payment_numbers?: string
          payment_template?: string
          tenant_id: string
          updated_at?: string
          whatsapp_auto_booking?: boolean
          whatsapp_auto_paid?: boolean
          whatsapp_direct?: boolean
          whatsapp_last_attempt_at?: string | null
          whatsapp_last_success_at?: string | null
          whatsapp_test_number?: string
        }
        Update: {
          auto_generate_invoices?: boolean
          booking_template?: string
          business_name?: string
          business_phone?: string
          invoice_footer?: string
          paid_template?: string
          payment_numbers?: string
          payment_template?: string
          tenant_id?: string
          updated_at?: string
          whatsapp_auto_booking?: boolean
          whatsapp_auto_paid?: boolean
          whatsapp_direct?: boolean
          whatsapp_last_attempt_at?: string | null
          whatsapp_last_success_at?: string | null
          whatsapp_test_number?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_whatsapp_ai_settings: {
        Row: {
          enabled: boolean
          paused_until: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          paused_until?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          enabled?: boolean
          paused_until?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_whatsapp_ai_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_whatsapp_sessions: {
        Row: {
          connected_name: string | null
          connected_phone: string | null
          connection_status: string
          created_at: string
          last_connected_at: string | null
          last_error: string | null
          omdaa_session_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          connected_name?: string | null
          connected_phone?: string | null
          connection_status?: string
          created_at?: string
          last_connected_at?: string | null
          last_error?: string | null
          omdaa_session_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          connected_name?: string | null
          connected_phone?: string | null
          connection_status?: string
          created_at?: string
          last_connected_at?: string | null
          last_error?: string | null
          omdaa_session_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_whatsapp_sessions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenants: {
        Row: {
          created_at: string
          id: string
          name: string
          slug: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          slug: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          slug?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      user_notifications: {
        Row: {
          audience: string
          body: string
          category: string
          created_at: string
          expires_at: string | null
          id: string
          payload: NonNullable<Json>
          read_at: string | null
          recipient_user_id: string
          tenant_id: string | null
          title: string
        }
        ComputedFields: never
        Insert: {
          audience: string
          body: string
          category: string
          created_at?: string
          expires_at?: string | null
          id?: string
          payload?: NonNullable<Json>
          read_at?: string | null
          recipient_user_id: string
          tenant_id?: string | null
          title: string
        }
        Update: {
          audience?: string
          body?: string
          category?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          payload?: NonNullable<Json>
          read_at?: string | null
          recipient_user_id?: string
          tenant_id?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_notifications_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      whatsapp_incoming_messages: {
        Row: {
          body: string
          created_at: string
          error: string | null
          from_number: string
          id: string
          processed_at: string | null
          provider_message_id: string
          reply_body: string | null
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          error?: string | null
          from_number: string
          id?: string
          processed_at?: string | null
          provider_message_id: string
          reply_body?: string | null
          status?: string
          tenant_id: string
        }
        Update: {
          body?: string
          created_at?: string
          error?: string | null
          from_number?: string
          id?: string
          processed_at?: string | null
          provider_message_id?: string
          reply_body?: string | null
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_incoming_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_messages: {
        Row: {
          body: string
          created_at: string
          customer_id: string | null
          error: string | null
          id: string
          invoice_ids: string[]
          kind: string
          provider_message_id: string | null
          status: string
          tenant_id: string
          to_number: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          customer_id?: string | null
          error?: string | null
          id?: string
          invoice_ids?: string[]
          kind: string
          provider_message_id?: string | null
          status: string
          tenant_id?: string
          to_number: string
        }
        Update: {
          body?: string
          created_at?: string
          customer_id?: string | null
          error?: string | null
          id?: string
          invoice_ids?: string[]
          kind?: string
          provider_message_id?: string | null
          status?: string
          tenant_id?: string
          to_number?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_messages_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_messages_tenant_customer_fkey"
            columns: ["tenant_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["tenant_id", "id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      assistant_execute_action: {
        Args: { p_approve: boolean; p_id: string }
        Returns: Json
      }
      cairo_today: { Args: Record<PropertyKey, never>; Returns: string }
      complete_invoice_image_cleanup: {
        Args: { p_ids: string[] }
        Returns: undefined
      }
      current_tenant_id: { Args: Record<PropertyKey, never>; Returns: string }
      current_user_tenant_status: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      dashboard_stats: { Args: Record<PropertyKey, never>; Returns: Json }
      delete_tenant_account_data: {
        Args: { p_user_id: string }
        Returns: string
      }
      generate_due_invoices: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      generate_invoices: { Args: { p_period: string }; Returns: number }
      get_invoice_image_cleanup_batch: {
        Args: Record<PropertyKey, never>
        Returns: {
          id: string
          path: string
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      import_backup: { Args: { payload: Json }; Returns: Json }
      import_backup_internal: { Args: { payload: Json }; Returns: Json }
      invoice_issue_date: { Args: { p_period: string }; Returns: string }
      is_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      platform_owner_tenant_id: { Args: Record<PropertyKey, never>; Returns: string | null }
      is_tenant_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      issue_scheduled_renewal_invoices: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      nl_date: { Args: { _v: string }; Returns: string }
      nl_nearest_cycle: { Args: { _d: string; _day: number }; Returns: string }
      nl_num: { Args: { _v: string }; Returns: number }
      nl_ts: { Args: { _v: string }; Returns: string }
      payment_deadline: {
        Args: { p_issue: string; p_renewal_day: number }
        Returns: string
      }
      save_tenant_assistant_thread: {
        Args: {
          p_contents: Json
          p_messages: Json
          p_thread_id: string
          p_title: string
        }
        Returns: undefined
      }
      signup_allowed: { Args: { _email: string }; Returns: boolean }
    }
    Enums: {
      app_role: "owner"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["owner"],
    },
  },
} as const
