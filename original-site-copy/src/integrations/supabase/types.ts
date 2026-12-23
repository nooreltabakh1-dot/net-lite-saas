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
      account_assistant_settings: {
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
      tenant_assistant_preferences: {
        Row: {
          model: string
          owner_id: string
          tenant_id: string
          updated_at: string
        }
        Insert: {
          model?: string
          owner_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          model?: string
          owner_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      account_whatsapp_connections: {
        Row: {
          connected_name: string | null
          connected_phone: string | null
          connection_status: string
          created_at: string
          id: string
          last_connected_at: string | null
          last_error: string | null
          omdaa_session_id: string
          owner_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          connected_name?: string | null
          connected_phone?: string | null
          connection_status?: string
          created_at?: string
          id?: string
          last_connected_at?: string | null
          last_error?: string | null
          omdaa_session_id: string
          owner_id: string
          updated_at?: string
        }
        Update: {
          connected_name?: string | null
          connected_phone?: string | null
          connection_status?: string
          created_at?: string
          id?: string
          last_connected_at?: string | null
          last_error?: string | null
          omdaa_session_id?: string
          owner_id?: string
          updated_at?: string
        }
        Relationships: []
      }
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
          my_etisalat_number: string | null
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
          my_etisalat_number?: string | null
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
          my_etisalat_number?: string | null
          legacy_id?: string | null
          name?: string
          notes?: string
          tenant_id?: string
          updated_at?: string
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
          is_public: boolean
          legacy_id: string | null
          minutes: number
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
          is_public?: boolean
          legacy_id?: string | null
          minutes?: number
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
          is_public?: boolean
          legacy_id?: string | null
          minutes?: number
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
      tenant_section_requests: {
        Row: {
          admin_note: string
          created_at: string
          created_tenant_id: string | null
          id: string
          merchant_note: string
          requested_section: string
          reviewed_at: string | null
          reviewed_by: string | null
          source_tenant_id: string
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          admin_note?: string
          created_at?: string
          created_tenant_id?: string | null
          id?: string
          merchant_note?: string
          requested_section?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_tenant_id: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          admin_note?: string
          created_at?: string
          created_tenant_id?: string | null
          id?: string
          merchant_note?: string
          requested_section?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          source_tenant_id?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_section_requests_source_tenant_id_fkey"
            columns: ["source_tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_section_requests_created_tenant_id_fkey"
            columns: ["created_tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_user_context: {
        Row: {
          active_tenant_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active_tenant_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          active_tenant_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_user_context_active_tenant_id_fkey"
            columns: ["active_tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_whatsapp_connection_assignments: {
        Row: {
          account_owner_id: string
          connection_id: string
          created_at: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_owner_id: string
          connection_id: string
          created_at?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          account_owner_id?: string
          connection_id?: string
          created_at?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_whatsapp_connection_assignments_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "account_whatsapp_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_whatsapp_connection_assignments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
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
          family_discount_push_enabled: boolean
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
          family_discount_push_enabled?: boolean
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
          family_discount_push_enabled?: boolean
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
      whatsapp_booking_send_claims: {
        Row: {
          body_hash: string
          created_at: string
          customer_id: string
          state: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          body_hash: string
          created_at?: string
          customer_id: string
          state?: string
          tenant_id?: string
        }
        Update: {
          body_hash?: string
          created_at?: string
          customer_id?: string
          state?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_booking_send_claims_tenant_customer_fkey"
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
      update_family_group: {
        Args: {
          p_group_id: string
          p_group_number: string
          p_name: string
          p_kind: string
          p_expiry_date: string | null
          p_my_etisalat_number: string | null
          p_notes: string
        }
        Returns: number
      }
      assistant_execute_action: {
        Args: { p_approve: boolean; p_id: string }
        Returns: Json
      }
      create_customer_with_subscription: {
        Args: {
          p_activation_number: string
          p_family_number: string
          p_is_vip: boolean
          p_name: string
          p_notes: string
          p_package_id: string
          p_renewal_day: number
          p_renewal_number: string
          p_status: string
          p_whatsapp_number: string
        }
        Returns: string
      }
      cairo_today: { Args: Record<PropertyKey, never>; Returns: string }
      claim_whatsapp_booking_send: {
        Args: { p_body_hash: string; p_customer_id: string }
        Returns: boolean
      }
      customer_payment_summary: {
        Args: Record<PropertyKey, never>
        Returns: {
          customer_id: string
          has_any_invoice: boolean
          pending_deadlines: string[]
        }[]
      }
      current_tenant_id: { Args: Record<PropertyKey, never>; Returns: string }
      current_user_tenant_context: {
        Args: Record<PropertyKey, never>
        Returns: {
          current_tenant_id: string | null
          current_user_tenant_status: string | null
          current_user_tenant_suspension_reason: string | null
          current_user_tenant_deletion_status: string | null
          is_tenant_admin: boolean
          tenant_slug: string | null
        }[]
      }
      get_platform_maintenance_context: {
        Args: Record<PropertyKey, never>
        Returns: { enabled: boolean; message: string; allowed: boolean }[]
      }
      current_user_tenant_status: { Args: Record<PropertyKey, never>; Returns: string | null }
      current_user_tenant_suspension_reason: { Args: Record<PropertyKey, never>; Returns: string | null }
      current_user_tenant_deletion_status: { Args: Record<PropertyKey, never>; Returns: string | null }
      dashboard_stats: { Args: Record<PropertyKey, never>; Returns: Json }
      generate_due_invoices: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      generate_invoices: { Args: { p_period: string }; Returns: number }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      import_backup: { Args: { payload: Json }; Returns: Json }
      import_backup_merchant: { Args: { payload: Json }; Returns: Json }
      import_backup_internal: { Args: { payload: Json }; Returns: Json }
      invoice_issue_date: { Args: { p_period: string }; Returns: string }
      is_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      platform_owner_tenant_id: { Args: Record<PropertyKey, never>; Returns: string | null }
      is_tenant_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      review_tenant_section_request: {
        Args: { p_admin_note?: string; p_approve: boolean; p_request_id: string }
        Returns: string
      }
      set_current_tenant: { Args: { p_tenant_id: string }; Returns: string }
      merchant_price_link: { Args: Record<PropertyKey, never>; Returns: string }
      public_price_list: { Args: { p_token: string }; Returns: Json }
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
      submit_tenant_application: {
        Args: {
          p_business_name: string
          p_contact_name: string
          p_email: string
          p_notes?: string
          p_phone?: string
        }
        Returns: string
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
