export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      account_transfers: {
        Row: {
          amount: number;
          created_at: string;
          deleted_at: string | null;
          description: string;
          destination_account_id: string;
          id: string;
          idempotency_key: string;
          notes: string | null;
          revision: number;
          source_account_id: string;
          transfer_date: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          amount: number;
          created_at?: string;
          deleted_at?: string | null;
          description: string;
          destination_account_id: string;
          id?: string;
          idempotency_key: string;
          notes?: string | null;
          revision?: number;
          source_account_id: string;
          transfer_date: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          amount?: number;
          created_at?: string;
          deleted_at?: string | null;
          description?: string;
          destination_account_id?: string;
          id?: string;
          idempotency_key?: string;
          notes?: string | null;
          revision?: number;
          source_account_id?: string;
          transfer_date?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "account_transfers_destination_account_id_fkey";
            columns: ["destination_account_id"];
            isOneToOne: false;
            referencedRelation: "payment_methods";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "account_transfers_source_account_id_fkey";
            columns: ["source_account_id"];
            isOneToOne: false;
            referencedRelation: "payment_methods";
            referencedColumns: ["id"];
          },
        ];
      };
      account_balance_entries: {
        Row: {
          amount: number;
          created_at: string;
          effective_date: string;
          entry_type: string;
          id: string;
          idempotency_key: string | null;
          note: string | null;
          payment_method_id: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          amount: number;
          created_at?: string;
          effective_date: string;
          entry_type: string;
          id?: string;
          idempotency_key?: string | null;
          note?: string | null;
          payment_method_id: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          amount?: number;
          created_at?: string;
          effective_date?: string;
          entry_type?: string;
          id?: string;
          idempotency_key?: string | null;
          note?: string | null;
          payment_method_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "account_balance_entries_payment_method_id_fkey";
            columns: ["payment_method_id"];
            isOneToOne: false;
            referencedRelation: "payment_methods";
            referencedColumns: ["id"];
          },
        ];
      };
      categories: {
        Row: {
          created_at: string;
          deleted_at: string | null;
          group_type: string;
          icon: string;
          id: string;
          is_default: boolean;
          monthly_limit: number | null;
          name: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          deleted_at?: string | null;
          group_type: string;
          icon?: string;
          id?: string;
          is_default?: boolean;
          monthly_limit?: number | null;
          name: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          deleted_at?: string | null;
          group_type?: string;
          icon?: string;
          id?: string;
          is_default?: boolean;
          monthly_limit?: number | null;
          name?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      category_budgets: {
        Row: {
          user_id: string;
          month: string;
          category_id: string;
          amount_cents: number;
          deleted_at: string | null;
        };
        Insert: {
          user_id?: string;
          month: string;
          category_id: string;
          amount_cents: number;
          deleted_at?: string | null;
        };
        Update: { amount_cents?: number; deleted_at?: string | null };
        Relationships: [
          {
            foreignKeyName: "category_budgets_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
        ];
      };
      cooling_items: {
        Row: {
          added_at: string;
          amount_cents: number;
          cooling_days: number;
          created_at: string;
          id: string;
          name: string;
          notes: string | null;
          purchased_transaction_id: string | null;
          status: string;
          updated_at: string;
          url: string | null;
          user_id: string;
        };
        Insert: {
          added_at?: string;
          amount_cents: number;
          cooling_days?: number;
          created_at?: string;
          id?: string;
          name: string;
          notes?: string | null;
          purchased_transaction_id?: string | null;
          status?: string;
          updated_at?: string;
          url?: string | null;
          user_id?: string;
        };
        Update: {
          added_at?: string;
          amount_cents?: number;
          cooling_days?: number;
          created_at?: string;
          id?: string;
          name?: string;
          notes?: string | null;
          purchased_transaction_id?: string | null;
          status?: string;
          updated_at?: string;
          url?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "cooling_items_purchased_transaction_fk";
            columns: ["purchased_transaction_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      fixed_commitments: {
        Row: {
          amount: number;
          cadence: string;
          category_id: string | null;
          created_at: string;
          custom_interval_months: number | null;
          deleted_at: string | null;
          end_date: string | null;
          id: string;
          include_in_safe_to_spend: boolean;
          is_enabled: boolean;
          name: string;
          payment_method_id: string | null;
          start_date: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          amount: number;
          cadence: string;
          category_id?: string | null;
          created_at?: string;
          custom_interval_months?: number | null;
          deleted_at?: string | null;
          end_date?: string | null;
          id?: string;
          include_in_safe_to_spend?: boolean;
          is_enabled?: boolean;
          name: string;
          payment_method_id?: string | null;
          start_date: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          amount?: number;
          cadence?: string;
          category_id?: string | null;
          created_at?: string;
          custom_interval_months?: number | null;
          deleted_at?: string | null;
          end_date?: string | null;
          id?: string;
          include_in_safe_to_spend?: boolean;
          is_enabled?: boolean;
          name?: string;
          payment_method_id?: string | null;
          start_date?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fixed_commitments_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fixed_commitments_payment_method_id_fkey";
            columns: ["payment_method_id"];
            isOneToOne: false;
            referencedRelation: "payment_methods";
            referencedColumns: ["id"];
          },
        ];
      };
      goals: {
        Row: {
          color: string;
          created_at: string;
          current_amount: number;
          deadline: string;
          deleted_at: string | null;
          icon: string;
          id: string;
          name: string;
          target_amount: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          color?: string;
          created_at?: string;
          current_amount?: number;
          deadline: string;
          deleted_at?: string | null;
          icon?: string;
          id?: string;
          name: string;
          target_amount: number;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          color?: string;
          created_at?: string;
          current_amount?: number;
          deadline?: string;
          deleted_at?: string | null;
          icon?: string;
          id?: string;
          name?: string;
          target_amount?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      installment_occurrences: {
        Row: {
          statement_entry_id: string | null;
          prior_due_date: string | null;
          amount: number;
          created_at: string;
          deleted_at: string | null;
          due_date: string;
          external_reference: string | null;
          id: string;
          installment_number: number;
          plan_id: string;
          settled_at: string | null;
          status: string;
          transaction_id: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          statement_entry_id?: string | null;
          prior_due_date?: string | null;
          amount: number;
          created_at?: string;
          deleted_at?: string | null;
          due_date: string;
          external_reference?: string | null;
          id?: string;
          installment_number: number;
          plan_id: string;
          settled_at?: string | null;
          status: string;
          transaction_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          statement_entry_id?: string | null;
          prior_due_date?: string | null;
          amount?: number;
          created_at?: string;
          deleted_at?: string | null;
          due_date?: string;
          external_reference?: string | null;
          id?: string;
          installment_number?: number;
          plan_id?: string;
          settled_at?: string | null;
          status?: string;
          transaction_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "installment_occurrences_plan_owner_fk";
            columns: ["user_id", "plan_id"];
            isOneToOne: false;
            referencedRelation: "installment_plans";
            referencedColumns: ["user_id", "id"];
          },
          {
            foreignKeyName: "installment_occurrences_transaction_id_fkey";
            columns: ["transaction_id"];
            isOneToOne: true;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      installment_plans: {
        Row: {
          financed_purchase_id: string | null;
          amount_mode: string;
          category_id: string;
          completed_at: string | null;
          created_at: string;
          current_installment: number;
          current_occurrence_date: string;
          deleted_at: string | null;
          description: string;
          entered_amount: number;
          id: string;
          idempotency_key: string;
          installment_amount: number;
          linked_fixed_commitment_id: string | null;
          original_purchase_date: string | null;
          payment_method_id: string;
          request_fingerprint: string;
          status: string;
          total_amount: number;
          total_installments: number;
          updated_at: string;
          user_id: string;
          version: number;
        };
        Insert: {
          financed_purchase_id?: string | null;
          amount_mode: string;
          category_id: string;
          completed_at?: string | null;
          created_at?: string;
          current_installment: number;
          current_occurrence_date: string;
          deleted_at?: string | null;
          description: string;
          entered_amount: number;
          id?: string;
          idempotency_key: string;
          installment_amount: number;
          linked_fixed_commitment_id?: string | null;
          original_purchase_date?: string | null;
          payment_method_id: string;
          request_fingerprint: string;
          status?: string;
          total_amount: number;
          total_installments: number;
          updated_at?: string;
          user_id?: string;
          version?: number;
        };
        Update: {
          financed_purchase_id?: string | null;
          amount_mode?: string;
          category_id?: string;
          completed_at?: string | null;
          created_at?: string;
          current_installment?: number;
          current_occurrence_date?: string;
          deleted_at?: string | null;
          description?: string;
          entered_amount?: number;
          id?: string;
          idempotency_key?: string;
          installment_amount?: number;
          linked_fixed_commitment_id?: string | null;
          original_purchase_date?: string | null;
          payment_method_id?: string;
          request_fingerprint?: string;
          status?: string;
          total_amount?: number;
          total_installments?: number;
          updated_at?: string;
          user_id?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "installment_plans_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "installment_plans_linked_fixed_commitment_id_fkey";
            columns: ["linked_fixed_commitment_id"];
            isOneToOne: false;
            referencedRelation: "fixed_commitments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "installment_plans_payment_method_id_fkey";
            columns: ["payment_method_id"];
            isOneToOne: false;
            referencedRelation: "payment_methods";
            referencedColumns: ["id"];
          },
        ];
      };
      installment_retirement_allocations: {
        Row: {
          created_at: string;
          id: string;
          installment_group_id: string;
          is_enabled: boolean;
          monthly_amount: number;
          notes: string | null;
          starts_month: string;
          target_id: string | null;
          target_type: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          installment_group_id: string;
          is_enabled?: boolean;
          monthly_amount: number;
          notes?: string | null;
          starts_month: string;
          target_id?: string | null;
          target_type: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          installment_group_id?: string;
          is_enabled?: boolean;
          monthly_amount?: number;
          notes?: string | null;
          starts_month?: string;
          target_id?: string | null;
          target_type?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      monthly_budgets: {
        Row: {
          created_at: string;
          deleted_at: string | null;
          id: string;
          income: number | null;
          month: string;
          needs_limit: number | null;
          savings_limit: number | null;
          updated_at: string;
          user_id: string;
          wants_limit: number | null;
        };
        Insert: {
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          income?: number | null;
          month: string;
          needs_limit?: number | null;
          savings_limit?: number | null;
          updated_at?: string;
          user_id?: string;
          wants_limit?: number | null;
        };
        Update: {
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          income?: number | null;
          month?: string;
          needs_limit?: number | null;
          savings_limit?: number | null;
          updated_at?: string;
          user_id?: string;
          wants_limit?: number | null;
        };
        Relationships: [];
      };
      payment_methods: {
        Row: {
          balance_tracking_enabled: boolean;
          closing_day: number | null;
          created_at: string;
          credit_limit: number | null;
          deleted_at: string | null;
          due_day: number | null;
          id: string;
          name: string;
          type: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          balance_tracking_enabled?: boolean;
          closing_day?: number | null;
          created_at?: string;
          credit_limit?: number | null;
          deleted_at?: string | null;
          due_day?: number | null;
          id?: string;
          name: string;
          type: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          balance_tracking_enabled?: boolean;
          closing_day?: number | null;
          created_at?: string;
          credit_limit?: number | null;
          deleted_at?: string | null;
          due_day?: number | null;
          id?: string;
          name?: string;
          type?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      privacy_requests: {
        Row: {
          details: string | null;
          id: string;
          request_type: string;
          requested_at: string;
          resolved_at: string | null;
          response: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          details?: string | null;
          id?: string;
          request_type: string;
          requested_at?: string;
          resolved_at?: string | null;
          response?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          details?: string | null;
          id?: string;
          request_type?: string;
          requested_at?: string;
          resolved_at?: string | null;
          response?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          created_at: string;
          deleted_at: string | null;
          email: string | null;
          id: string;
          name: string | null;
          terms_accepted: boolean;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          deleted_at?: string | null;
          email?: string | null;
          id: string;
          name?: string | null;
          terms_accepted?: boolean;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          deleted_at?: string | null;
          email?: string | null;
          id?: string;
          name?: string | null;
          terms_accepted?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      reconciliation_batches: {
        Row: {
          account_id: string;
          created_at: string;
          currency: string;
          financial_plan: string | null;
          financial_plan_signature: string | null;
          id: string;
          ledger_fingerprint: string;
          period_end: string;
          period_start: string;
          source_fingerprint: string;
          status: string;
          user_id: string;
        };
        Insert: {
          account_id: string;
          created_at?: string;
          currency: string;
          financial_plan?: string | null;
          financial_plan_signature?: string | null;
          id?: string;
          ledger_fingerprint: string;
          period_end: string;
          period_start: string;
          source_fingerprint: string;
          status?: string;
          user_id: string;
        };
        Update: {
          account_id?: string;
          created_at?: string;
          currency?: string;
          financial_plan?: string | null;
          financial_plan_signature?: string | null;
          id?: string;
          ledger_fingerprint?: string;
          period_end?: string;
          period_start?: string;
          source_fingerprint?: string;
          status?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      reconciliation_events: {
        Row: {
          action: string;
          batch_id: string;
          created_at: string;
          id: string;
          key_hash: string;
          plan_hash: string;
          receipt: Json;
          user_id: string;
        };
        Insert: {
          action: string;
          batch_id: string;
          created_at?: string;
          id?: string;
          key_hash: string;
          plan_hash: string;
          receipt: Json;
          user_id: string;
        };
        Update: {
          action?: string;
          batch_id?: string;
          created_at?: string;
          id?: string;
          key_hash?: string;
          plan_hash?: string;
          receipt?: Json;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reconciliation_events_user_id_batch_id_fkey";
            columns: ["user_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "reconciliation_batches";
            referencedColumns: ["user_id", "id"];
          },
        ];
      };
      reconciliation_lines: {
        Row: {
          action: string;
          batch_id: string;
          expected_revision: number | null;
          id: string;
          position: number;
          proposed: Json;
          reason: string | null;
          source_key: string;
          transaction_id: string | null;
          user_id: string;
        };
        Insert: {
          action: string;
          batch_id: string;
          expected_revision?: number | null;
          id?: string;
          position: number;
          proposed: Json;
          reason?: string | null;
          source_key: string;
          transaction_id?: string | null;
          user_id: string;
        };
        Update: {
          action?: string;
          batch_id?: string;
          expected_revision?: number | null;
          id?: string;
          position?: number;
          proposed?: Json;
          reason?: string | null;
          source_key?: string;
          transaction_id?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reconciliation_lines_user_id_batch_id_fkey";
            columns: ["user_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "reconciliation_batches";
            referencedColumns: ["user_id", "id"];
          },
        ];
      };
      reconciliation_links: {
        Row: {
          account_id: string;
          batch_id: string;
          id: string;
          removed_at: string | null;
          source_key: string;
          transaction_id: string;
          user_id: string;
        };
        Insert: {
          account_id: string;
          batch_id: string;
          id?: string;
          removed_at?: string | null;
          source_key: string;
          transaction_id: string;
          user_id: string;
        };
        Update: {
          account_id?: string;
          batch_id?: string;
          id?: string;
          removed_at?: string | null;
          source_key?: string;
          transaction_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reconciliation_links_user_id_batch_id_fkey";
            columns: ["user_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "reconciliation_batches";
            referencedColumns: ["user_id", "id"];
          },
        ];
      };
      sinking_funds: {
        Row: {
          created_at: string;
          current_amount: number;
          deleted_at: string | null;
          emoji: string;
          expected_use_date: string | null;
          id: string;
          is_enabled: boolean;
          monthly_target: number;
          name: string;
          notes: string | null;
          target_amount: number | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          current_amount?: number;
          deleted_at?: string | null;
          emoji?: string;
          expected_use_date?: string | null;
          id?: string;
          is_enabled?: boolean;
          monthly_target?: number;
          name: string;
          notes?: string | null;
          target_amount?: number | null;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          current_amount?: number;
          deleted_at?: string | null;
          emoji?: string;
          expected_use_date?: string | null;
          id?: string;
          is_enabled?: boolean;
          monthly_target?: number;
          name?: string;
          notes?: string | null;
          target_amount?: number | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      mcp_mutation_audit: {
        Row: {
          action: string;
          entity_id: string | null;
          error_code: string | null;
          id: string;
          idempotency_key_hash: string;
          occurred_at: string;
          request_fingerprint: string;
          success: boolean;
          tool_name: string;
          user_id: string;
        };
        Insert: {
          action: string;
          entity_id?: string | null;
          error_code?: string | null;
          id?: string;
          idempotency_key_hash: string;
          occurred_at?: string;
          request_fingerprint: string;
          success: boolean;
          tool_name: string;
          user_id: string;
        };
        Update: {
          action?: string;
          entity_id?: string | null;
          error_code?: string | null;
          id?: string;
          idempotency_key_hash?: string;
          occurred_at?: string;
          request_fingerprint?: string;
          success?: boolean;
          tool_name?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      mcp_mutation_idempotency: {
        Row: {
          created_at: string;
          id: string;
          idempotency_key_hash: string;
          payload_hash: string;
          result_entity_id: string | null;
          status: string;
          tool_name: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          idempotency_key_hash: string;
          payload_hash: string;
          result_entity_id?: string | null;
          status: string;
          tool_name: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          idempotency_key_hash?: string;
          payload_hash?: string;
          result_entity_id?: string | null;
          status?: string;
          tool_name?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      shared_expense_audit_events: {
        Row: {
          action: string;
          created_at: string;
          id: number;
          member_id: string | null;
          request_fingerprint: string;
          shared_expense_id: string;
          transaction_id: string;
          user_id: string;
        };
        Insert: {
          action: string;
          created_at?: string;
          id?: never;
          member_id?: string | null;
          request_fingerprint: string;
          shared_expense_id: string;
          transaction_id: string;
          user_id: string;
        };
        Update: never;
        Relationships: [
          {
            foreignKeyName: "shared_expense_audit_events_member_id_fkey";
            columns: ["member_id"];
            isOneToOne: false;
            referencedRelation: "shared_expense_members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shared_expense_audit_events_shared_expense_id_fkey";
            columns: ["shared_expense_id"];
            isOneToOne: false;
            referencedRelation: "shared_expenses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shared_expense_audit_events_transaction_id_fkey";
            columns: ["transaction_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      shared_expense_members: {
        Row: {
          amount: number;
          created_at: string;
          deleted_at: string | null;
          id: string;
          name: string;
          notes: string | null;
          receive_idempotency_key: string | null;
          receive_request_fingerprint: string | null;
          received_at: string | null;
          reimbursement_payment_method_id: string | null;
          reimbursement_transaction_id: string | null;
          shared_expense_id: string;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          amount: number;
          created_at?: string;
          deleted_at?: string | null;
          id: string;
          name: string;
          notes?: string | null;
          receive_idempotency_key?: string | null;
          receive_request_fingerprint?: string | null;
          received_at?: string | null;
          reimbursement_payment_method_id?: string | null;
          reimbursement_transaction_id?: string | null;
          shared_expense_id: string;
          status: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          amount?: number;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          name?: string;
          notes?: string | null;
          receive_idempotency_key?: string | null;
          receive_request_fingerprint?: string | null;
          received_at?: string | null;
          reimbursement_payment_method_id?: string | null;
          reimbursement_transaction_id?: string | null;
          shared_expense_id?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "shared_expense_members_reimbursement_payment_method_id_fkey";
            columns: ["reimbursement_payment_method_id"];
            isOneToOne: false;
            referencedRelation: "payment_methods";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shared_expense_members_reimbursement_transaction_id_fkey";
            columns: ["reimbursement_transaction_id"];
            isOneToOne: true;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shared_expense_members_shared_expense_id_fkey";
            columns: ["shared_expense_id"];
            isOneToOne: false;
            referencedRelation: "shared_expenses";
            referencedColumns: ["id"];
          },
        ];
      };
      shared_expenses: {
        Row: {
          created_at: string;
          deleted_at: string | null;
          id: string;
          idempotency_key: string;
          original_transaction_id: string;
          request_fingerprint: string;
          revision: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          deleted_at?: string | null;
          id: string;
          idempotency_key: string;
          original_transaction_id: string;
          request_fingerprint: string;
          revision?: number;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          idempotency_key?: string;
          original_transaction_id?: string;
          request_fingerprint?: string;
          revision?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "shared_expenses_original_transaction_id_fkey";
            columns: ["original_transaction_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      transactions: {
        Row: {
          advanced_at: string | null;
          advanced_to_month: string | null;
          amount: number;
          category_id: string | null;
          counts_toward_fun_money: boolean;
          created_at: string;
          date: string;
          deleted_at: string | null;
          description: string;
          entry_idempotency_key: string | null;
          entry_kind: string;
          fixed_commitment_id: string | null;
          id: string;
          import_batch_id: string | null;
          installment_amount: number | null;
          installment_amount_mode: string | null;
          installment_completed_at: string | null;
          installment_current_number: number | null;
          installment_group_id: string | null;
          installment_number: number | null;
          installment_total: number | null;
          kind: string;
          notes: string | null;
          payment_method_id: string | null;
          reconciliation_revision: number;
          related_invoice_id: string | null;
          related_transaction_id: string | null;
          transfer_id: string | null;
          transfer_side: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          advanced_at?: string | null;
          advanced_to_month?: string | null;
          amount: number;
          category_id?: string | null;
          counts_toward_fun_money?: boolean;
          created_at?: string;
          date: string;
          deleted_at?: string | null;
          description: string;
          entry_idempotency_key?: string | null;
          entry_kind?: string;
          fixed_commitment_id?: string | null;
          id?: string;
          import_batch_id?: string | null;
          installment_amount?: number | null;
          installment_amount_mode?: string | null;
          installment_completed_at?: string | null;
          installment_current_number?: number | null;
          installment_group_id?: string | null;
          installment_number?: number | null;
          installment_total?: number | null;
          kind: string;
          notes?: string | null;
          payment_method_id?: string | null;
          reconciliation_revision?: number;
          related_invoice_id?: string | null;
          related_transaction_id?: string | null;
          transfer_id?: string | null;
          transfer_side?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          advanced_at?: string | null;
          advanced_to_month?: string | null;
          amount?: number;
          category_id?: string | null;
          counts_toward_fun_money?: boolean;
          created_at?: string;
          date?: string;
          deleted_at?: string | null;
          description?: string;
          entry_idempotency_key?: string | null;
          entry_kind?: string;
          fixed_commitment_id?: string | null;
          id?: string;
          import_batch_id?: string | null;
          installment_amount?: number | null;
          installment_amount_mode?: string | null;
          installment_completed_at?: string | null;
          installment_current_number?: number | null;
          installment_group_id?: string | null;
          installment_number?: number | null;
          installment_total?: number | null;
          kind?: string;
          notes?: string | null;
          payment_method_id?: string | null;
          reconciliation_revision?: number;
          related_invoice_id?: string | null;
          related_transaction_id?: string | null;
          transfer_id?: string | null;
          transfer_side?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "transactions_transfer_id_fkey";
            columns: ["transfer_id"];
            isOneToOne: false;
            referencedRelation: "account_transfers";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "transactions_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "transactions_related_transaction_id_fkey";
            columns: ["related_transaction_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "transactions_fixed_commitment_fk";
            columns: ["fixed_commitment_id"];
            isOneToOne: false;
            referencedRelation: "fixed_commitments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "transactions_payment_method_id_fkey";
            columns: ["payment_method_id"];
            isOneToOne: false;
            referencedRelation: "payment_methods";
            referencedColumns: ["id"];
          },
        ];
      };
      transaction_import_batches: {
        Row: {
          created_at: string;
          id: string;
          idempotency_key: string;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id: string;
          idempotency_key: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          idempotency_key?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      sinking_fund_entries: {
        Row: {
          amount: number;
          created_at: string;
          entry_type: string;
          id: string;
          idempotency_key: string;
          note: string | null;
          sinking_fund_id: string;
          user_id: string;
        };
        Insert: {
          amount: number;
          created_at?: string;
          entry_type: string;
          id?: string;
          idempotency_key: string;
          note?: string | null;
          sinking_fund_id: string;
          user_id?: string;
        };
        Update: never;
        Relationships: [];
      };
      goal_fund_entries: {
        Row: {
          amount: number;
          created_at: string;
          entry_type: string;
          goal_id: string;
          id: string;
          idempotency_key: string;
          note: string | null;
          user_id: string;
        };
        Insert: {
          amount: number;
          created_at?: string;
          entry_type: string;
          goal_id: string;
          id?: string;
          idempotency_key: string;
          note?: string | null;
          user_id?: string;
        };
        Update: never;
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      apply_reconciliation: {
        Args: { p_batch_id: string; p_key_hash: string };
        Returns: Json;
      };
      capture_reconciliation_revision: {
        Args: { p_end: string; p_start: string };
        Returns: string;
      };
      reverse_reconciliation: {
        Args: { p_action: string; p_batch_id: string; p_key_hash: string };
        Returns: Json;
      };
      stage_reconciliation: {
        Args: {
          p_account_id: string;
          p_financial_plan?: string;
          p_financial_plan_signature?: string;
          p_ledger_fingerprint: string;
          p_lines: Json;
          p_period_end: string;
          p_period_start: string;
          p_source_fingerprint: string;
        };
        Returns: string;
      };
      verify_reconciliation: {
        Args: {
          p_batch_id: string;
          p_key_hash: string;
          p_proof: string;
          p_signature: string;
        };
        Returns: Json;
      };
      set_category_budget: {
        Args: {
          p_month: string;
          p_category_id: string;
          p_amount_cents: number;
        };
        Returns: undefined;
      };
      add_goal_funds: {
        Args: { p_amount: number; p_goal_id: string; p_user_id: string };
        Returns: boolean;
      };
      calculate_total_saved: {
        Args: { p_selected_month: string };
        Returns: number;
      };
      create_account_transfer: {
        Args: {
          p_amount: number;
          p_description: string;
          p_destination_account_id: string;
          p_idempotency_key: string;
          p_notes: string | null;
          p_source_account_id: string;
          p_transfer_date: string;
          p_transfer_id: string;
        };
        Returns: {
          created_transfer_id: string;
          current_revision: number;
          replayed: boolean;
        }[];
      };
      create_installment_plan: {
        Args: {
          p_amount_mode: string;
          p_category_id: string;
          p_counts_toward_fun_money: boolean;
          p_create_transaction: boolean;
          p_current_installment: number;
          p_current_occurrence_date: string;
          p_description: string;
          p_entered_amount: number;
          p_idempotency_key: string;
          p_installment_amount: number;
          p_linked_fixed_commitment_id: string | null;
          p_notes: string | null;
          p_occurrences: Json;
          p_payment_method_id: string;
          p_plan_id: string;
          p_request_fingerprint: string;
          p_total_amount: number;
          p_total_installments: number;
          p_transaction_id: string;
        };
        Returns: {
          created_plan_id: string;
          created_transaction_id: string;
          replayed: boolean;
        }[];
      };
      create_income_refund: {
        Args: {
          p_idempotency_key: string;
          p_original_transaction_id: string;
          p_description: string;
          p_amount: number;
          p_date: string;
          p_payment_method_id: string;
        };
        Returns: { created_transaction_id: string; replayed: boolean }[];
      };
      create_reimbursement: {
        Args: {
          p_amount: number;
          p_date: string;
          p_description: string;
          p_idempotency_key: string;
          p_notes: string | null;
          p_original_transaction_id: string;
          p_payment_method_id: string | null;
          p_transaction_id: string;
        };
        Returns: {
          created_transaction_id: string;
          replayed: boolean;
        }[];
      };
      create_shared_expense: {
        Args: {
          p_amount: number;
          p_category_id: string;
          p_counts_toward_fun_money: boolean;
          p_date: string;
          p_description: string;
          p_idempotency_key: string;
          p_members: Json;
          p_notes: string | null;
          p_original_transaction_id: string;
          p_payment_method_id: string;
          p_request_fingerprint: string;
          p_shared_expense_id: string;
        };
        Returns: {
          created_shared_expense_id: string;
          created_transaction_id: string;
          replayed: boolean;
        }[];
      };
      get_transaction_reimbursement_context: {
        Args: { p_transaction_ids: string[] };
        Returns: {
          gross_amount: number;
          members: Json;
          net_amount: number;
          original_amount: number;
          original_description: string;
          original_transaction_id: string;
          pending_amount: number;
          reimbursed_amount: number;
          reimbursement_group_id: string | null;
          transaction_id: string;
        }[];
      };
      delete_installment: {
        Args: { p_plan_id: string };
        Returns: string;
      };
      delete_account_transfer: {
        Args: { p_expected_revision: number; p_transfer_id: string };
        Returns: number;
      };
      delete_payment_method_if_empty: {
        Args: { p_payment_method_id: string };
        Returns: boolean;
      };
      record_goal_fund_entry: {
        Args: {
          p_amount: number;
          p_entry_type: string;
          p_goal_id: string;
          p_idempotency_key: string;
          p_note: string | null;
        };
        Returns: number;
      };
      receive_shared_expense_member: {
        Args: {
          p_description: string;
          p_idempotency_key: string;
          p_member_id: string;
          p_notes: string | null;
          p_payment_method_id: string;
          p_received_at: string;
          p_reimbursement_transaction_id: string;
          p_request_fingerprint: string;
        };
        Returns: {
          created_transaction_id: string;
          replayed: boolean;
        }[];
      };
      record_sinking_fund_entry: {
        Args: {
          p_amount: number;
          p_entry_type: string;
          p_idempotency_key: string;
          p_note: string | null;
          p_sinking_fund_id: string;
        };
        Returns: number;
      };
      preview_delete_installment: {
        Args: { p_plan_id: string };
        Returns: Json;
      };
      preview_account_transfer: {
        Args: {
          p_amount: number;
          p_destination_account_id: string;
          p_expected_revision: number | null;
          p_source_account_id: string;
          p_transfer_date: string;
          p_transfer_id: string | null;
        };
        Returns: Json;
      };
      preview_installment_commitment_conversion: {
        Args: {
          p_category_id: string | null;
          p_current_occurrence_date: string;
          p_fixed_commitment_id: string;
          p_installment_amount: number;
          p_payment_method_id: string | null;
        };
        Returns: Json;
      };
      restore_installment: {
        Args: { p_plan_id: string };
        Returns: string;
      };
      restore_account_transfer: {
        Args: { p_expected_revision: number; p_transfer_id: string };
        Returns: number;
      };
      update_account_transfer: {
        Args: {
          p_amount: number;
          p_description: string;
          p_destination_account_id: string;
          p_expected_revision: number;
          p_notes: string | null;
          p_source_account_id: string;
          p_transfer_date: string;
          p_transfer_id: string;
        };
        Returns: number;
      };
      reconcile_financed_installment_charge: {
        Args: {
          p_plan: string;
          p_number: number;
          p_version: number;
          p_amount: number;
          p_bank_date: string;
          p_bank_reference: string;
          p_billed: boolean;
        };
        Returns: number;
      };
      recover_final_installment: {
        Args: {
          p_plan: string;
          p_version: number;
          p_statement: string;
          p_due: string;
          p_recovered: boolean;
        };
        Returns: number;
      };
      register_financed_installment: {
        Args: {
          p_plan: string;
          p_purchase: string;
          p_statement: string;
          p_amount: number;
          p_first: string;
          p_second: string;
          p_third: string;
          p_active: boolean;
          p_version: number;
        };
        Returns: string;
      };
      progress_installment_pair: {
        Args: {
          p_action: string;
          p_base_version: number;
          p_charge: string;
          p_charge_amount: number;
          p_charge_date: string;
          p_existing: string;
          p_existing_revision: number;
          p_plan: string;
          p_previous: number;
          p_version: number;
        };
        Returns: Json;
      };
      save_installment_retirement_allocations: {
        Args: {
          p_allocations: Json;
          p_group_id: string;
          p_starts_month: string;
        };
        Returns: {
          created_at: string;
          id: string;
          installment_group_id: string;
          is_enabled: boolean;
          monthly_amount: number;
          notes: string | null;
          starts_month: string;
          target_id: string | null;
          target_type: string;
          updated_at: string;
          user_id: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "installment_retirement_allocations";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
