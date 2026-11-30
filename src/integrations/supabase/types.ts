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
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      admin_audit_logs: {
        Row: {
          action: string
          admin_id: string
          created_at: string
          entity_id: string | null
          entity_type: string
          id: string
          ip_address: string | null
          new_value: Json | null
          old_value: Json | null
          user_agent: string | null
        }
        Insert: {
          action: string
          admin_id: string
          created_at?: string
          entity_id?: string | null
          entity_type: string
          id?: string
          ip_address?: string | null
          new_value?: Json | null
          old_value?: Json | null
          user_agent?: string | null
        }
        Update: {
          action?: string
          admin_id?: string
          created_at?: string
          entity_id?: string | null
          entity_type?: string
          id?: string
          ip_address?: string | null
          new_value?: Json | null
          old_value?: Json | null
          user_agent?: string | null
        }
        Relationships: []
      }
      admin_role_page_access: {
        Row: {
          created_at: string
          page_path: string
          role: Database["public"]["Enums"]["app_role"]
          updated_by: string | null
        }
        Insert: {
          created_at?: string
          page_path: string
          role: Database["public"]["Enums"]["app_role"]
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          page_path?: string
          role?: Database["public"]["Enums"]["app_role"]
          updated_by?: string | null
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          category: string
          created_at: string
          description: string | null
          id: string
          key: string
          updated_at: string
          updated_by: string | null
          value: Json
        }
        Insert: {
          category?: string
          created_at?: string
          description?: string | null
          id?: string
          key: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Update: {
          category?: string
          created_at?: string
          description?: string | null
          id?: string
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Relationships: []
      }
      backup_logs: {
        Row: {
          backup_type: string
          completed_at: string | null
          created_by: string | null
          error_message: string | null
          file_size: number | null
          file_url: string | null
          id: string
          started_at: string | null
          status: string
          tables_included: string[] | null
        }
        Insert: {
          backup_type?: string
          completed_at?: string | null
          created_by?: string | null
          error_message?: string | null
          file_size?: number | null
          file_url?: string | null
          id?: string
          started_at?: string | null
          status?: string
          tables_included?: string[] | null
        }
        Update: {
          backup_type?: string
          completed_at?: string | null
          created_by?: string | null
          error_message?: string | null
          file_size?: number | null
          file_url?: string | null
          id?: string
          started_at?: string | null
          status?: string
          tables_included?: string[] | null
        }
        Relationships: []
      }
      backup_schedules: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          last_run_at: string | null
          name: string
          next_run_at: string | null
          schedule_day: number | null
          schedule_time: string
          schedule_type: string
          tables_included: string[] | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          last_run_at?: string | null
          name: string
          next_run_at?: string | null
          schedule_day?: number | null
          schedule_time?: string
          schedule_type?: string
          tables_included?: string[] | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          last_run_at?: string | null
          name?: string
          next_run_at?: string | null
          schedule_day?: number | null
          schedule_time?: string
          schedule_type?: string
          tables_included?: string[] | null
          updated_at?: string
        }
        Relationships: []
      }
      broadcast_notifications: {
		Row: {
			created_at: string
			created_by: string | null
			id: string
			message: string
			link: string | null
			scheduled_at: string | null
          sent_at: string | null
          sent_count: number | null
          status: string
          target_audience: string
          target_roles: string[] | null
          title: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
			id?: string
			message: string
			link?: string | null
			scheduled_at?: string | null
          sent_at?: string | null
          sent_count?: number | null
          status?: string
          target_audience?: string
          target_roles?: string[] | null
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
			id?: string
			message?: string
			link?: string | null
			scheduled_at?: string | null
          sent_at?: string | null
          sent_count?: number | null
          status?: string
          target_audience?: string
          target_roles?: string[] | null
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      categories: {
        Row: {
          created_at: string | null
          description: string | null
          icon: string | null
          id: string
          is_active: boolean | null
          name: string
          slug: string
          sort_order: number | null
          updated_at: string | null
        }
        Insert: {
          created_at?: string | null
          description?: string | null
          icon?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          slug: string
          sort_order?: number | null
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          description?: string | null
          icon?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          slug?: string
          sort_order?: number | null
          updated_at?: string | null
        }
        Relationships: []
      }
      chat_messages: {
        Row: {
          auto_delete_at: string | null
          chat_type: string | null
          created_at: string
          id: string
          image_url: string | null
          is_read: boolean
          message: string
          order_id: string
          receiver_id: string
          sender_id: string
        }
        Insert: {
          auto_delete_at?: string | null
          chat_type?: string | null
          created_at?: string
          id?: string
          image_url?: string | null
          is_read?: boolean
          message: string
          order_id: string
          receiver_id: string
          sender_id: string
        }
        Update: {
          auto_delete_at?: string | null
          chat_type?: string | null
          created_at?: string
          id?: string
          image_url?: string | null
          is_read?: boolean
          message?: string
          order_id?: string
          receiver_id?: string
          sender_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      courier_balance_logs: {
        Row: {
          amount: number
          balance_after: number
          balance_before: number
          courier_id: string
          created_at: string
          description: string | null
          id: string
          order_id: string | null
          type: string
        }
        Insert: {
          amount?: number
          balance_after?: number
          balance_before?: number
          courier_id: string
          created_at?: string
          description?: string | null
          id?: string
          order_id?: string | null
          type: string
        }
        Update: {
          amount?: number
          balance_after?: number
          balance_before?: number
          courier_id?: string
          created_at?: string
          description?: string | null
          id?: string
          order_id?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "courier_balance_logs_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "couriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "courier_balance_logs_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "public_couriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "courier_balance_logs_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      courier_deposits: {
        Row: {
          admin_notes: string | null
          amount: number
          approved_by: string | null
          courier_id: string
          created_at: string
          id: string
          processed_at: string | null
          proof_url: string | null
          status: string
        }
        Insert: {
          admin_notes?: string | null
          amount?: number
          approved_by?: string | null
          courier_id: string
          created_at?: string
          id?: string
          processed_at?: string | null
          proof_url?: string | null
          status?: string
        }
        Update: {
          admin_notes?: string | null
          amount?: number
          approved_by?: string | null
          courier_id?: string
          created_at?: string
          id?: string
          processed_at?: string | null
          proof_url?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "courier_deposits_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "couriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "courier_deposits_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "public_couriers"
            referencedColumns: ["id"]
          },
        ]
      }
      courier_earnings: {
        Row: {
          amount: number
          courier_id: string
          created_at: string
          id: string
          order_id: string | null
          paid_at: string | null
          status: string
          type: string
        }
        Insert: {
          amount?: number
          courier_id: string
          created_at?: string
          id?: string
          order_id?: string | null
          paid_at?: string | null
          status?: string
          type?: string
        }
        Update: {
          amount?: number
          courier_id?: string
          created_at?: string
          id?: string
          order_id?: string | null
          paid_at?: string | null
          status?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "courier_earnings_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "couriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "courier_earnings_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "public_couriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "courier_earnings_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      courier_withdrawal_requests: {
        Row: {
          account_holder: string
          account_number: string
          admin_notes: string | null
          amount: number
          bank_name: string
          courier_id: string
          created_at: string | null
          id: string
          processed_at: string | null
          processed_by: string | null
          status: string | null
          updated_at: string | null
        }
        Insert: {
          account_holder: string
          account_number: string
          admin_notes?: string | null
          amount: number
          bank_name: string
          courier_id: string
          created_at?: string | null
          id?: string
          processed_at?: string | null
          processed_by?: string | null
          status?: string | null
          updated_at?: string | null
        }
        Update: {
          account_holder?: string
          account_number?: string
          admin_notes?: string | null
          amount?: number
          bank_name?: string
          courier_id?: string
          created_at?: string | null
          id?: string
          processed_at?: string | null
          processed_by?: string | null
          status?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "courier_withdrawal_requests_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "couriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "courier_withdrawal_requests_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "public_couriers"
            referencedColumns: ["id"]
          },
        ]
      }
      couriers: {
        Row: {
          address: string
          approved_at: string | null
          approved_by: string | null
          available_balance: number | null
          bank_account_name: string | null
          bank_account_number: string | null
          bank_name: string | null
          city: string
          created_at: string
          current_lat: number | null
          current_lng: number | null
          date_of_birth: string | null
          district: string
          email: string | null
          id: string
          is_available: boolean
          ktp_image_url: string
          ktp_number: string
          last_location_update: string | null
          name: string
          pending_balance: number | null
          phone: string
          photo_url: string
          province: string
          registered_at: string | null
          registration_status: string
          rejection_reason: string | null
          status: string
          subdistrict: string
          total_withdrawn: number | null
          updated_at: string
          user_id: string | null
          vehicle_image_url: string
          vehicle_plate: string | null
          vehicle_type: string
          verifikator_code: string | null
          verifikator_id: string | null
          village_id: string | null
        }
        Insert: {
          address: string
          approved_at?: string | null
          approved_by?: string | null
          available_balance?: number | null
          bank_account_name?: string | null
          bank_account_number?: string | null
          bank_name?: string | null
          city: string
          created_at?: string
          current_lat?: number | null
          current_lng?: number | null
          date_of_birth?: string | null
          district: string
          email?: string | null
          id?: string
          is_available?: boolean
          ktp_image_url: string
          ktp_number: string
          last_location_update?: string | null
          name: string
          pending_balance?: number | null
          phone: string
          photo_url: string
          province: string
          registered_at?: string | null
          registration_status?: string
          rejection_reason?: string | null
          status?: string
          subdistrict: string
          total_withdrawn?: number | null
          updated_at?: string
          user_id?: string | null
          vehicle_image_url: string
          vehicle_plate?: string | null
          vehicle_type?: string
          verifikator_code?: string | null
          verifikator_id?: string | null
          village_id?: string | null
        }
        Update: {
          address?: string
          approved_at?: string | null
          approved_by?: string | null
          available_balance?: number | null
          bank_account_name?: string | null
          bank_account_number?: string | null
          bank_name?: string | null
          city?: string
          created_at?: string
          current_lat?: number | null
          current_lng?: number | null
          date_of_birth?: string | null
          district?: string
          email?: string | null
          id?: string
          is_available?: boolean
          ktp_image_url?: string
          ktp_number?: string
          last_location_update?: string | null
          name?: string
          pending_balance?: number | null
          phone?: string
          photo_url?: string
          province?: string
          registered_at?: string | null
          registration_status?: string
          rejection_reason?: string | null
          status?: string
          subdistrict?: string
          total_withdrawn?: number | null
          updated_at?: string
          user_id?: string | null
          vehicle_image_url?: string
          vehicle_plate?: string | null
          vehicle_type?: string
          verifikator_code?: string | null
          verifikator_id?: string | null
          village_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "couriers_village_id_fkey"
            columns: ["village_id"]
            isOneToOne: false
            referencedRelation: "villages"
            referencedColumns: ["id"]
          },
        ]
      }
      flash_sales: {
        Row: {
          created_at: string
          end_time: string
          flash_price: number
          id: string
          merchant_id: string
          original_price: number
          product_id: string
          reason: string | null
          start_time: string
          status: string
          stock_available: number
          stock_sold: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          end_time: string
          flash_price: number
          id?: string
          merchant_id: string
          original_price: number
          product_id: string
          reason?: string | null
          start_time?: string
          status?: string
          stock_available?: number
          stock_sold?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          end_time?: string
          flash_price?: number
          id?: string
          merchant_id?: string
          original_price?: number
          product_id?: string
          reason?: string | null
          start_time?: string
          status?: string
          stock_available?: number
          stock_sold?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "flash_sales_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "flash_sales_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "flash_sales_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      group_announcements: {
        Row: {
          created_at: string | null
          group_id: string | null
          id: string
          message: string
          title: string
          verifikator_id: string | null
        }
        Insert: {
          created_at?: string | null
          group_id?: string | null
          id?: string
          message: string
          title: string
          verifikator_id?: string | null
        }
        Update: {
          created_at?: string | null
          group_id?: string | null
          id?: string
          message?: string
          title?: string
          verifikator_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "group_announcements_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "trade_groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_members: {
        Row: {
          group_id: string
          id: string
          joined_at: string
          merchant_id: string
          status: string
        }
        Insert: {
          group_id: string
          id?: string
          joined_at?: string
          merchant_id: string
          status?: string
        }
        Update: {
          group_id?: string
          id?: string
          joined_at?: string
          merchant_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_members_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "trade_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_members_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_members_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
        ]
      }
      halal_regulations: {
        Row: {
          content: string
          created_at: string | null
          id: string
          updated_at: string | null
        }
        Insert: {
          content: string
          created_at?: string | null
          id?: string
          updated_at?: string | null
        }
        Update: {
          content?: string
          created_at?: string | null
          id?: string
          updated_at?: string | null
        }
        Relationships: []
      }
      insurance_fund: {
        Row: {
          amount: number
          claim_reason: string | null
          created_at: string | null
          evidence_urls: string[] | null
          id: string
          merchant_id: string
          order_id: string | null
          processed_at: string | null
          processed_by: string | null
          status: string | null
          type: string
        }
        Insert: {
          amount: number
          claim_reason?: string | null
          created_at?: string | null
          evidence_urls?: string[] | null
          id?: string
          merchant_id: string
          order_id?: string | null
          processed_at?: string | null
          processed_by?: string | null
          status?: string | null
          type: string
        }
        Update: {
          amount?: number
          claim_reason?: string | null
          created_at?: string | null
          evidence_urls?: string[] | null
          id?: string
          merchant_id?: string
          order_id?: string | null
          processed_at?: string | null
          processed_by?: string | null
          status?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "insurance_fund_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "insurance_fund_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "insurance_fund_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      kas_payments: {
        Row: {
          amount: number
          collected_by: string | null
          created_at: string
          group_id: string
          id: string
          invoice_note: string | null
          merchant_id: string
          notes: string | null
          payment_date: string | null
          payment_month: number
          payment_year: number
          sent_at: string | null
          status: string
          updated_at: string
        }
        Insert: {
          amount: number
          collected_by?: string | null
          created_at?: string
          group_id: string
          id?: string
          invoice_note?: string | null
          merchant_id: string
          notes?: string | null
          payment_date?: string | null
          payment_month: number
          payment_year: number
          sent_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          collected_by?: string | null
          created_at?: string
          group_id?: string
          id?: string
          invoice_note?: string | null
          merchant_id?: string
          notes?: string | null
          payment_date?: string | null
          payment_month?: number
          payment_year?: number
          sent_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "kas_payments_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "trade_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kas_payments_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kas_payments_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
        ]
      }
      merchant_favorites: {
        Row: {
          created_at: string
          id: string
          merchant_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          merchant_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          merchant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "merchant_favorites_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchant_favorites_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
        ]
      }
      merchant_gallery: {
        Row: {
          caption: string | null
          created_at: string
          id: string
          image_url: string
          merchant_id: string
          sort_order: number | null
        }
        Insert: {
          caption?: string | null
          created_at?: string
          id?: string
          image_url: string
          merchant_id: string
          sort_order?: number | null
        }
        Update: {
          caption?: string | null
          created_at?: string
          id?: string
          image_url?: string
          merchant_id?: string
          sort_order?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "merchant_gallery_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchant_gallery_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
        ]
      }
      merchant_subscriptions: {
        Row: {
          created_at: string
          expired_at: string
          id: string
          merchant_id: string
          package_id: string
          paid_at: string | null
          payment_amount: number
          payment_status: string
          started_at: string
          status: string
          transaction_quota: number
          updated_at: string
          used_quota: number
        }
        Insert: {
          created_at?: string
          expired_at: string
          id?: string
          merchant_id: string
          package_id: string
          paid_at?: string | null
          payment_amount?: number
          payment_status?: string
          started_at?: string
          status?: string
          transaction_quota?: number
          updated_at?: string
          used_quota?: number
        }
        Update: {
          created_at?: string
          expired_at?: string
          id?: string
          merchant_id?: string
          package_id?: string
          paid_at?: string | null
          payment_amount?: number
          payment_status?: string
          started_at?: string
          status?: string
          transaction_quota?: number
          updated_at?: string
          used_quota?: number
        }
        Relationships: [
          {
            foreignKeyName: "merchant_subscriptions_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchant_subscriptions_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchant_subscriptions_package_id_fkey"
            columns: ["package_id"]
            isOneToOne: false
            referencedRelation: "transaction_packages"
            referencedColumns: ["id"]
          },
        ]
      }
      merchants: {
        Row: {
          address: string | null
          approved_at: string | null
          approved_by: string | null
          available_balance: number | null
          badge: string | null
          bank_account_name: string | null
          bank_account_number: string | null
          bank_name: string | null
          business_category: string | null
          business_description: string | null
          city: string | null
          classification_price: string | null
          close_time: string | null
          cod_max_amount: number | null
          cod_max_distance_km: number | null
          cover_image_url: string | null
          created_at: string
          current_subscription_id: string | null
          district: string | null
          group_id: string | null
          halal_certificate_url: string | null
          halal_status: string | null
          id: string
          image_url: string | null
          is_open: boolean
          is_verified: boolean | null
          ktp_url: string | null
          location_lat: number | null
          location_lng: number | null
          name: string
          notification_sound_enabled: boolean | null
          open_time: string | null
          order_mode: string
          payment_cod_enabled: boolean | null
          payment_transfer_enabled: boolean | null
          pending_balance: number | null
          phone: string | null
          province: string | null
          qris_image_url: string | null
          rating_avg: number | null
          rating_count: number | null
          registered_at: string | null
          registration_status: string
          rejection_reason: string | null
          slug: string | null
          status: string
          subdistrict: string | null
          total_withdrawn: number | null
          trade_group: string | null
          updated_at: string
          user_id: string | null
          verified_at: string | null
          verified_by: string | null
          verifikator_code: string | null
          verifikator_id: string | null
          village_id: string | null
        }
        Insert: {
          address?: string | null
          approved_at?: string | null
          approved_by?: string | null
          available_balance?: number | null
          badge?: string | null
          bank_account_name?: string | null
          bank_account_number?: string | null
          bank_name?: string | null
          business_category?: string | null
          business_description?: string | null
          city?: string | null
          classification_price?: string | null
          close_time?: string | null
          cod_max_amount?: number | null
          cod_max_distance_km?: number | null
          cover_image_url?: string | null
          created_at?: string
          current_subscription_id?: string | null
          district?: string | null
          group_id?: string | null
          halal_certificate_url?: string | null
          halal_status?: string | null
          id?: string
          image_url?: string | null
          is_open?: boolean
          is_verified?: boolean | null
          ktp_url?: string | null
          location_lat?: number | null
          location_lng?: number | null
          name: string
          notification_sound_enabled?: boolean | null
          open_time?: string | null
          order_mode?: string
          payment_cod_enabled?: boolean | null
          payment_transfer_enabled?: boolean | null
          pending_balance?: number | null
          phone?: string | null
          province?: string | null
          qris_image_url?: string | null
          rating_avg?: number | null
          rating_count?: number | null
          registered_at?: string | null
          registration_status?: string
          rejection_reason?: string | null
          slug?: string | null
          status?: string
          subdistrict?: string | null
          total_withdrawn?: number | null
          trade_group?: string | null
          updated_at?: string
          user_id?: string | null
          verified_at?: string | null
          verified_by?: string | null
          verifikator_code?: string | null
          verifikator_id?: string | null
          village_id?: string | null
        }
        Update: {
          address?: string | null
          approved_at?: string | null
          approved_by?: string | null
          available_balance?: number | null
          badge?: string | null
          bank_account_name?: string | null
          bank_account_number?: string | null
          bank_name?: string | null
          business_category?: string | null
          business_description?: string | null
          city?: string | null
          classification_price?: string | null
          close_time?: string | null
          cod_max_amount?: number | null
          cod_max_distance_km?: number | null
          cover_image_url?: string | null
          created_at?: string
          current_subscription_id?: string | null
          district?: string | null
          group_id?: string | null
          halal_certificate_url?: string | null
          halal_status?: string | null
          id?: string
          image_url?: string | null
          is_open?: boolean
          is_verified?: boolean | null
          ktp_url?: string | null
          location_lat?: number | null
          location_lng?: number | null
          name?: string
          notification_sound_enabled?: boolean | null
          open_time?: string | null
          order_mode?: string
          payment_cod_enabled?: boolean | null
          payment_transfer_enabled?: boolean | null
          pending_balance?: number | null
          phone?: string | null
          province?: string | null
          qris_image_url?: string | null
          rating_avg?: number | null
          rating_count?: number | null
          registered_at?: string | null
          registration_status?: string
          rejection_reason?: string | null
          slug?: string | null
          status?: string
          subdistrict?: string | null
          total_withdrawn?: number | null
          trade_group?: string | null
          updated_at?: string
          user_id?: string | null
          verified_at?: string | null
          verified_by?: string | null
          verifikator_code?: string | null
          verifikator_id?: string | null
          village_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "merchants_current_subscription_id_fkey"
            columns: ["current_subscription_id"]
            isOneToOne: false
            referencedRelation: "merchant_subscriptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchants_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "trade_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchants_village_id_fkey"
            columns: ["village_id"]
            isOneToOne: false
            referencedRelation: "villages"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          created_at: string
          id: string
          is_read: boolean
          link: string | null
          message: string
          read_at: string | null
          title: string
          type: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_read?: boolean
          link?: string | null
          message: string
          read_at?: string | null
          title: string
          type?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_read?: boolean
          link?: string | null
          message?: string
          read_at?: string | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: []
      }
      order_items: {
        Row: {
          created_at: string
          id: string
          order_id: string
          product_id: string | null
          product_name: string
          product_price: number
          quantity: number
          subtotal: number
        }
        Insert: {
          created_at?: string
          id?: string
          order_id: string
          product_id?: string | null
          product_name: string
          product_price: number
          quantity: number
          subtotal: number
        }
        Update: {
          created_at?: string
          id?: string
          order_id?: string
          product_id?: string | null
          product_name?: string
          product_price?: number
          quantity?: number
          subtotal?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          assigned_at: string | null
          auto_complete_at: string | null
          buyer_distance_km: number | null
          buyer_id: string
          cancellation_reason: string | null
          cancellation_type: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          cod_confirmed_at: string | null
          cod_rejected_at: string | null
          cod_rejection_reason: string | null
          cod_service_fee: number | null
          confirmation_deadline: string | null
          confirmed_at: string | null
          courier_id: string | null
          created_at: string
          delivered_at: string | null
          delivery_address: string | null
          delivery_lat: number | null
          delivery_lng: number | null
          delivery_name: string | null
          delivery_phone: string | null
          delivery_type: string
          flash_sale_discount: number | null
          handled_by: string
          has_review: boolean | null
          id: string
          is_flash_sale: boolean | null
          is_self_delivery: boolean | null
          merchant_id: string | null
          notes: string | null
          payment_channel: string | null
          payment_invoice_id: string | null
          payment_invoice_url: string | null
          payment_method: string | null
          payment_paid_at: string | null
          payment_proof_url: string | null
          payment_status: string | null
          picked_up_at: string | null
          pod_image_url: string | null
          pod_notes: string | null
          pod_uploaded_at: string | null
          rejection_reason: string | null
          shipping_cost: number
          status: string
          subtotal: number
          total: number
          updated_at: string
        }
        Insert: {
          assigned_at?: string | null
          auto_complete_at?: string | null
          buyer_distance_km?: number | null
          buyer_id: string
          cancellation_reason?: string | null
          cancellation_type?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          cod_confirmed_at?: string | null
          cod_rejected_at?: string | null
          cod_rejection_reason?: string | null
          cod_service_fee?: number | null
          confirmation_deadline?: string | null
          confirmed_at?: string | null
          courier_id?: string | null
          created_at?: string
          delivered_at?: string | null
          delivery_address?: string | null
          delivery_lat?: number | null
          delivery_lng?: number | null
          delivery_name?: string | null
          delivery_phone?: string | null
          delivery_type?: string
          flash_sale_discount?: number | null
          handled_by?: string
          has_review?: boolean | null
          id?: string
          is_flash_sale?: boolean | null
          is_self_delivery?: boolean | null
          merchant_id?: string | null
          notes?: string | null
          payment_channel?: string | null
          payment_invoice_id?: string | null
          payment_invoice_url?: string | null
          payment_method?: string | null
          payment_paid_at?: string | null
          payment_proof_url?: string | null
          payment_status?: string | null
          picked_up_at?: string | null
          pod_image_url?: string | null
          pod_notes?: string | null
          pod_uploaded_at?: string | null
          rejection_reason?: string | null
          shipping_cost?: number
          status?: string
          subtotal?: number
          total?: number
          updated_at?: string
        }
        Update: {
          assigned_at?: string | null
          auto_complete_at?: string | null
          buyer_distance_km?: number | null
          buyer_id?: string
          cancellation_reason?: string | null
          cancellation_type?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          cod_confirmed_at?: string | null
          cod_rejected_at?: string | null
          cod_rejection_reason?: string | null
          cod_service_fee?: number | null
          confirmation_deadline?: string | null
          confirmed_at?: string | null
          courier_id?: string | null
          created_at?: string
          delivered_at?: string | null
          delivery_address?: string | null
          delivery_lat?: number | null
          delivery_lng?: number | null
          delivery_name?: string | null
          delivery_phone?: string | null
          delivery_type?: string
          flash_sale_discount?: number | null
          handled_by?: string
          has_review?: boolean | null
          id?: string
          is_flash_sale?: boolean | null
          is_self_delivery?: boolean | null
          merchant_id?: string | null
          notes?: string | null
          payment_channel?: string | null
          payment_invoice_id?: string | null
          payment_invoice_url?: string | null
          payment_method?: string | null
          payment_paid_at?: string | null
          payment_proof_url?: string | null
          payment_status?: string | null
          picked_up_at?: string | null
          pod_image_url?: string | null
          pod_notes?: string | null
          pod_uploaded_at?: string | null
          rejection_reason?: string | null
          shipping_cost?: number
          status?: string
          subtotal?: number
          total?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "couriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "public_couriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
        ]
      }
      page_views: {
        Row: {
          created_at: string
          id: string
          merchant_id: string | null
          page_type: string
          product_id: string | null
          viewer_id: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          merchant_id?: string | null
          page_type?: string
          product_id?: string | null
          viewer_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          merchant_id?: string | null
          page_type?: string
          product_id?: string | null
          viewer_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "page_views_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_views_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_views_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      password_reset_tokens: {
        Row: {
          created_at: string
          email: string
          expires_at: string
          id: string
          token: string
          used_at: string | null
        }
        Insert: {
          created_at?: string
          email: string
          expires_at: string
          id?: string
          token: string
          used_at?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          token?: string
          used_at?: string | null
        }
        Relationships: []
      }
      platform_fees: {
        Row: {
          collected_at: string | null
          courier_fee: number
          created_at: string
          fee_type: string
          id: string
          merchant_id: string | null
          merchant_revenue: number
          order_id: string | null
          order_total: number
          platform_fee: number
          platform_fee_percent: number
          shipping_cost: number
          status: string
        }
        Insert: {
          collected_at?: string | null
          courier_fee?: number
          created_at?: string
          fee_type?: string
          id?: string
          merchant_id?: string | null
          merchant_revenue?: number
          order_id?: string | null
          order_total?: number
          platform_fee?: number
          platform_fee_percent?: number
          shipping_cost?: number
          status?: string
        }
        Update: {
          collected_at?: string | null
          courier_fee?: number
          created_at?: string
          fee_type?: string
          id?: string
          merchant_id?: string | null
          merchant_revenue?: number
          order_id?: string | null
          order_total?: number
          platform_fee?: number
          platform_fee_percent?: number
          shipping_cost?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_fees_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_fees_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "platform_fees_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_outlets: {
        Row: {
          address: string | null
          created_at: string
          id: string
          is_active: boolean
          name: string
          phone: string | null
          tenant_id: string
          updated_at: string
        }
        Insert: {
          address?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          phone?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          phone?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_outlets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "pos_tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_packages: {
        Row: {
          created_at: string
          description: string | null
          duration_months: number
          id: string
          is_active: boolean
          name: string
          price: number
          sort_order: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          duration_months?: number
          id?: string
          is_active?: boolean
          name: string
          price?: number
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          duration_months?: number
          id?: string
          is_active?: boolean
          name?: string
          price?: number
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      pos_settings: {
        Row: {
          created_at: string
          font_size: string
          id: string
          invoice_footer: string | null
          invoice_header: string | null
          merchant_id: string
          paper_size: string
          show_address: boolean
          show_logo: boolean
          show_phone: boolean
          updated_at: string
        }
        Insert: {
          created_at?: string
          font_size?: string
          id?: string
          invoice_footer?: string | null
          invoice_header?: string | null
          merchant_id: string
          paper_size?: string
          show_address?: boolean
          show_logo?: boolean
          show_phone?: boolean
          updated_at?: string
        }
        Update: {
          created_at?: string
          font_size?: string
          id?: string
          invoice_footer?: string | null
          invoice_header?: string | null
          merchant_id?: string
          paper_size?: string
          show_address?: boolean
          show_logo?: boolean
          show_phone?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_settings_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: true
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_settings_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: true
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_subscriptions: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          created_at: string
          expired_at: string | null
          id: string
          is_trial: boolean
          merchant_id: string
          package_id: string | null
          payment_amount: number
          payment_proof_url: string | null
          payment_status: string
          rejection_reason: string | null
          started_at: string | null
          status: string
          updated_at: string
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          expired_at?: string | null
          id?: string
          is_trial?: boolean
          merchant_id: string
          package_id?: string | null
          payment_amount?: number
          payment_proof_url?: string | null
          payment_status?: string
          rejection_reason?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          expired_at?: string | null
          id?: string
          is_trial?: boolean
          merchant_id?: string
          package_id?: string | null
          payment_amount?: number
          payment_proof_url?: string | null
          payment_status?: string
          rejection_reason?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_subscriptions_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_subscriptions_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_subscriptions_package_id_fkey"
            columns: ["package_id"]
            isOneToOne: false
            referencedRelation: "pos_packages"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_tenants: {
        Row: {
          address: string | null
          created_at: string
          currency: string
          id: string
          is_active: boolean
          logo_url: string | null
          name: string
          phone: string | null
          store_name: string | null
          timezone: string
          updated_at: string
          user_id: string
        }
        Insert: {
          address?: string | null
          created_at?: string
          currency?: string
          id?: string
          is_active?: boolean
          logo_url?: string | null
          name: string
          phone?: string | null
          store_name?: string | null
          timezone?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          address?: string | null
          created_at?: string
          currency?: string
          id?: string
          is_active?: boolean
          logo_url?: string | null
          name?: string
          phone?: string | null
          store_name?: string | null
          timezone?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      pos_transactions: {
        Row: {
          cashier_name: string | null
          change_amount: number
          created_at: string
          customer_name: string | null
          discount: number
          id: string
          items: Json
          merchant_id: string
          notes: string | null
          payment_amount: number
          payment_method: string
          status: string
          subtotal: number
          tax: number
          total: number
          transaction_number: string
        }
        Insert: {
          cashier_name?: string | null
          change_amount?: number
          created_at?: string
          customer_name?: string | null
          discount?: number
          id?: string
          items?: Json
          merchant_id: string
          notes?: string | null
          payment_amount?: number
          payment_method?: string
          status?: string
          subtotal?: number
          tax?: number
          total?: number
          transaction_number: string
        }
        Update: {
          cashier_name?: string | null
          change_amount?: number
          created_at?: string
          customer_name?: string | null
          discount?: number
          id?: string
          items?: Json
          merchant_id?: string
          notes?: string | null
          payment_amount?: number
          payment_method?: string
          status?: string
          subtotal?: number
          tax?: number
          total?: number
          transaction_number?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_transactions_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_transactions_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
        ]
      }
      product_images: {
        Row: {
          created_at: string
          id: string
          image_url: string
          is_primary: boolean | null
          product_id: string
          sort_order: number | null
        }
        Insert: {
          created_at?: string
          id?: string
          image_url: string
          is_primary?: boolean | null
          product_id: string
          sort_order?: number | null
        }
        Update: {
          created_at?: string
          id?: string
          image_url?: string
          is_primary?: boolean | null
          product_id?: string
          sort_order?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "product_images_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      product_variants: {
        Row: {
          created_at: string
          id: string
          is_active: boolean | null
          name: string
          price_adjustment: number | null
          product_id: string
          sku: string | null
          sort_order: number | null
          stock: number | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean | null
          name: string
          price_adjustment?: number | null
          product_id: string
          sku?: string | null
          sort_order?: number | null
          stock?: number | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean | null
          name?: string
          price_adjustment?: number | null
          product_id?: string
          sku?: string | null
          sort_order?: number | null
          stock?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_variants_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          category: string
          category_id: string | null
          created_at: string
          description: string | null
          discount_end_date: string | null
          discount_percent: number | null
          id: string
          image_url: string | null
          is_active: boolean
          is_promo: boolean
          low_stock_threshold: number | null
          merchant_id: string
          min_stock_alert: number | null
          name: string
          order_count: number | null
          price: number
          sold_count: number
          stock: number
          shipping_weight_kg: number
          updated_at: string
          view_count: number | null
        }
        Insert: {
          category: string
          category_id?: string | null
          created_at?: string
          description?: string | null
          discount_end_date?: string | null
          discount_percent?: number | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          is_promo?: boolean
          low_stock_threshold?: number | null
          merchant_id: string
          min_stock_alert?: number | null
          name: string
          order_count?: number | null
          price: number
          sold_count?: number
          stock?: number
          shipping_weight_kg?: number
          updated_at?: string
          view_count?: number | null
        }
        Update: {
          category?: string
          category_id?: string | null
          created_at?: string
          description?: string | null
          discount_end_date?: string | null
          discount_percent?: number | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          is_promo?: boolean
          low_stock_threshold?: number | null
          merchant_id?: string
          min_stock_alert?: number | null
          name?: string
          order_count?: number | null
          price?: number
          sold_count?: number
          stock?: number
          shipping_weight_kg?: number
          updated_at?: string
          view_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "products_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          address: string | null
          address_detail: string | null
          avatar_url: string | null
          ktp_number: string | null
          block_reason: string | null
          blocked_at: string | null
          blocked_by: string | null
          city_id: string | null
          city_name: string | null
          cod_enabled: boolean | null
          cod_fail_count: number | null
          created_at: string
          district_id: string | null
          district_name: string | null
          email: string | null
          full_name: string
          id: string
          is_blocked: boolean | null
          is_verified_buyer: boolean | null
          phone: string | null
          province_id: string | null
          province_name: string | null
          trust_score: number | null
          updated_at: string
          user_id: string
          village: string | null
          village_id: string | null
          village_name: string | null
        }
        Insert: {
          address?: string | null
          address_detail?: string | null
          avatar_url?: string | null
          ktp_number?: string | null
          block_reason?: string | null
          blocked_at?: string | null
          blocked_by?: string | null
          city_id?: string | null
          city_name?: string | null
          cod_enabled?: boolean | null
          cod_fail_count?: number | null
          created_at?: string
          district_id?: string | null
          district_name?: string | null
          email?: string | null
          full_name?: string
          id?: string
          is_blocked?: boolean | null
          is_verified_buyer?: boolean | null
          phone?: string | null
          province_id?: string | null
          province_name?: string | null
          trust_score?: number | null
          updated_at?: string
          user_id: string
          village?: string | null
          village_id?: string | null
          village_name?: string | null
        }
        Update: {
          address?: string | null
          address_detail?: string | null
          avatar_url?: string | null
          ktp_number?: string | null
          block_reason?: string | null
          blocked_at?: string | null
          blocked_by?: string | null
          city_id?: string | null
          city_name?: string | null
          cod_enabled?: boolean | null
          cod_fail_count?: number | null
          created_at?: string
          district_id?: string | null
          district_name?: string | null
          email?: string | null
          full_name?: string
          id?: string
          is_blocked?: boolean | null
          is_verified_buyer?: boolean | null
          phone?: string | null
          province_id?: string | null
          province_name?: string | null
          trust_score?: number | null
          updated_at?: string
          user_id?: string
          village?: string | null
          village_id?: string | null
          village_name?: string | null
        }
        Relationships: []
      }
      promotions: {
        Row: {
          advertiser_id: string | null
          advertiser_type: string | null
          category_id: string | null
          click_count: number | null
          created_at: string
          end_date: string | null
          id: string
          image_url: string | null
          is_active: boolean | null
          is_approved: boolean | null
          is_paid: boolean | null
          link_id: string | null
          link_type: string | null
          link_url: string | null
          price: number | null
          sort_order: number | null
          start_date: string
          subtitle: string | null
          title: string | null
          type: string
          updated_at: string
          view_count: number | null
        }
        Insert: {
          advertiser_id?: string | null
          advertiser_type?: string | null
          category_id?: string | null
          click_count?: number | null
          created_at?: string
          end_date?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean | null
          is_approved?: boolean | null
          is_paid?: boolean | null
          link_id?: string | null
          link_type?: string | null
          link_url?: string | null
          price?: number | null
          sort_order?: number | null
          start_date?: string
          subtitle?: string | null
          title?: string | null
          type: string
          updated_at?: string
          view_count?: number | null
        }
        Update: {
          advertiser_id?: string | null
          advertiser_type?: string | null
          category_id?: string | null
          click_count?: number | null
          created_at?: string
          end_date?: string | null
          id?: string
          image_url?: string | null
          is_active?: boolean | null
          is_approved?: boolean | null
          is_paid?: boolean | null
          link_id?: string | null
          link_type?: string | null
          link_url?: string | null
          price?: number | null
          sort_order?: number | null
          start_date?: string
          subtitle?: string | null
          title?: string | null
          type?: string
          updated_at?: string
          view_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "promotions_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      push_delivery_logs: {
        Row: {
          created_at: string
          error_message: string | null
          id: string
          notification_job_id: string | null
          provider_status_code: number | null
          push_subscription_id: string | null
          recipient_user_id: string | null
          source: string
          status: string
          title: string
        }
        Insert: {
          created_at?: string
          error_message?: string | null
          id?: string
          notification_job_id?: string | null
          provider_status_code?: number | null
          push_subscription_id?: string | null
          recipient_user_id?: string | null
          source: string
          status: string
          title: string
        }
        Update: {
          created_at?: string
          error_message?: string | null
          id?: string
          notification_job_id?: string | null
          provider_status_code?: number | null
          push_subscription_id?: string | null
          recipient_user_id?: string | null
          source?: string
          status?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_delivery_logs_notification_job_id_fkey"
            columns: ["notification_job_id"]
            isOneToOne: false
            referencedRelation: "notification_delivery_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_delivery_logs_push_subscription_id_fkey"
            columns: ["push_subscription_id"]
            isOneToOne: false
            referencedRelation: "push_subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          p256dh: string
          timezone: string
          updated_at: string
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          p256dh: string
          timezone?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          p256dh?: string
          timezone?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      quota_tiers: {
        Row: {
          created_at: string
          credit_cost: number
          description: string | null
          id: string
          is_active: boolean
          max_price: number | null
          min_price: number
          sort_order: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          credit_cost?: number
          description?: string | null
          id?: string
          is_active?: boolean
          max_price?: number | null
          min_price?: number
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          credit_cost?: number
          description?: string | null
          id?: string
          is_active?: boolean
          max_price?: number | null
          min_price?: number
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      quota_usage_logs: {
        Row: {
          created_at: string
          credits_used: number
          id: string
          merchant_id: string
          notes: string | null
          order_id: string | null
          order_total: number
          remaining_quota: number
          subscription_id: string | null
        }
        Insert: {
          created_at?: string
          credits_used?: number
          id?: string
          merchant_id: string
          notes?: string | null
          order_id?: string | null
          order_total?: number
          remaining_quota?: number
          subscription_id?: string | null
        }
        Update: {
          created_at?: string
          credits_used?: number
          id?: string
          merchant_id?: string
          notes?: string | null
          order_id?: string | null
          order_total?: number
          remaining_quota?: number
          subscription_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quota_usage_logs_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quota_usage_logs_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quota_usage_logs_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quota_usage_logs_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "merchant_subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_limits: {
        Row: {
          action: string
          count: number | null
          created_at: string | null
          id: string
          identifier: string
          window_start: string | null
        }
        Insert: {
          action: string
          count?: number | null
          created_at?: string | null
          id?: string
          identifier: string
          window_start?: string | null
        }
        Update: {
          action?: string
          count?: number | null
          created_at?: string | null
          id?: string
          identifier?: string
          window_start?: string | null
        }
        Relationships: []
      }
      refund_settlements: {
        Row: {
          amount: number
          buyer_id: string
          completed_at: string | null
          created_at: string
          id: string
          idempotency_key: string
          last_error: string | null
          manual_evidence_path: string | null
          manual_verified_at: string | null
          manual_verified_by: string | null
          merchant_id: string | null
          order_id: string
          provider: string
          provider_amount: number | null
          provider_reference: string | null
          provider_status: string | null
          refund_request_id: string
          status: string
          updated_at: string
        }
        Insert: {
          amount: number
          buyer_id: string
          completed_at?: string
          created_at?: string
          id?: string
          idempotency_key: string
          last_error?: string | null
          manual_evidence_path?: string | null
          manual_verified_at?: string | null
          manual_verified_by?: string | null
          merchant_id?: string | null
          order_id: string
          provider?: string
          provider_amount?: number | null
          provider_reference?: string | null
          provider_status?: string | null
          refund_request_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          buyer_id?: string
          completed_at?: string | null
          created_at?: string
          id?: string
          idempotency_key?: string
          last_error?: string | null
          manual_evidence_path?: string | null
          manual_verified_at?: string | null
          manual_verified_by?: string | null
          merchant_id?: string | null
          order_id?: string
          provider?: string
          provider_amount?: number | null
          provider_reference?: string | null
          provider_status?: string | null
          refund_request_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      refund_requests: {
        Row: {
          admin_notes: string | null
          amount: number
          buyer_id: string
          created_at: string
          dispute_status: string | null
          evidence_urls: string[] | null
          id: string
          merchant_id: string | null
          merchant_response: string | null
          order_id: string
          processed_at: string | null
          processed_by: string | null
          reason: string
          refund_type: string | null
          settlement_id: string | null
          settlement_status: string | null
          status: string
          updated_at: string
        }
        Insert: {
          admin_notes?: string | null
          amount: number
          buyer_id: string
          created_at?: string
          dispute_status?: string | null
          evidence_urls?: string[] | null
          id?: string
          merchant_id?: string | null
          merchant_response?: string | null
          order_id: string
          processed_at?: string | null
          processed_by?: string | null
          reason: string
          refund_type?: string | null
          settlement_id?: string | null
          settlement_status?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          admin_notes?: string | null
          amount?: number
          buyer_id?: string
          created_at?: string
          dispute_status?: string | null
          evidence_urls?: string[] | null
          id?: string
          merchant_id?: string | null
          merchant_response?: string | null
          order_id?: string
          processed_at?: string | null
          processed_by?: string | null
          reason?: string
          refund_type?: string | null
          settlement_id?: string | null
          settlement_status?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "refund_requests_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refund_requests_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refund_requests_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      reviews: {
        Row: {
          buyer_id: string
          comment: string | null
          created_at: string | null
          id: string
          image_urls: string[] | null
          is_visible: boolean | null
          merchant_id: string
          merchant_replied_at: string | null
          merchant_reply: string | null
          order_id: string | null
          product_id: string
          rating: number
          updated_at: string | null
        }
        Insert: {
          buyer_id: string
          comment?: string | null
          created_at?: string | null
          id?: string
          image_urls?: string[] | null
          is_visible?: boolean | null
          merchant_id: string
          merchant_replied_at?: string | null
          merchant_reply?: string | null
          order_id?: string | null
          product_id: string
          rating: number
          updated_at?: string | null
        }
        Update: {
          buyer_id?: string
          comment?: string | null
          created_at?: string | null
          id?: string
          image_urls?: string[] | null
          is_visible?: boolean | null
          merchant_id?: string
          merchant_replied_at?: string | null
          merchant_reply?: string | null
          order_id?: string | null
          product_id?: string
          rating?: number
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reviews_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviews_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviews_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviews_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      ride_requests: {
        Row: {
          accepted_at: string | null
          cancellation_reason: string | null
          cancelled_at: string | null
          completed_at: string | null
          created_at: string
          destination_address: string
          destination_lat: number
          destination_lng: number
          distance_km: number
          driver_id: string | null
          estimated_fare: number
          final_fare: number | null
          id: string
          passenger_id: string
          picked_up_at: string | null
          pickup_address: string
          pickup_lat: number
          pickup_lng: number
          pickup_landmark: string | null
          rating: number | null
          rating_comment: string | null
          status: string
          updated_at: string
        }
        Insert: {
          accepted_at?: string | null
          cancellation_reason?: string | null
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          destination_address?: string
          destination_lat: number
          destination_lng: number
          distance_km?: number
          driver_id?: string | null
          estimated_fare?: number
          final_fare?: number | null
          id?: string
          passenger_id: string
          picked_up_at?: string | null
          pickup_address?: string
          pickup_lat: number
          pickup_lng: number
          pickup_landmark?: string | null
          rating?: number | null
          rating_comment?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          accepted_at?: string | null
          cancellation_reason?: string | null
          cancelled_at?: string | null
          completed_at?: string | null
          created_at?: string
          destination_address?: string
          destination_lat?: number
          destination_lng?: number
          distance_km?: number
          driver_id?: string | null
          estimated_fare?: number
          final_fare?: number | null
          id?: string
          passenger_id?: string
          picked_up_at?: string | null
          pickup_address?: string
          pickup_lat?: number
          pickup_lng?: number
          pickup_landmark?: string | null
          rating?: number | null
          rating_comment?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ride_requests_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "couriers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ride_requests_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "public_couriers"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_addresses: {
        Row: {
          address_detail: string | null
          city_id: string | null
          city_name: string | null
          created_at: string
          district_id: string | null
          district_name: string | null
          full_address: string | null
          id: string
          is_default: boolean
          label: string
          lat: number | null
          lng: number | null
          phone: string
          province_id: string | null
          province_name: string | null
          recipient_name: string
          updated_at: string
          user_id: string
          village_id: string | null
          village_name: string | null
        }
        Insert: {
          address_detail?: string | null
          city_id?: string | null
          city_name?: string | null
          created_at?: string
          district_id?: string | null
          district_name?: string | null
          full_address?: string | null
          id?: string
          is_default?: boolean
          label?: string
          lat?: number | null
          lng?: number | null
          phone: string
          province_id?: string | null
          province_name?: string | null
          recipient_name: string
          updated_at?: string
          user_id: string
          village_id?: string | null
          village_name?: string | null
        }
        Update: {
          address_detail?: string | null
          city_id?: string | null
          city_name?: string | null
          created_at?: string
          district_id?: string | null
          district_name?: string | null
          full_address?: string | null
          id?: string
          is_default?: boolean
          label?: string
          lat?: number | null
          lng?: number | null
          phone?: string
          province_id?: string | null
          province_name?: string | null
          recipient_name?: string
          updated_at?: string
          user_id?: string
          village_id?: string | null
          village_name?: string | null
        }
        Relationships: []
      }
      seo_settings: {
        Row: {
          canonical_url: string | null
          created_at: string | null
          description: string | null
          id: string
          keywords: string | null
          og_description: string | null
          og_image: string | null
          og_title: string | null
          page_path: string
          robots: string | null
          title: string | null
          updated_at: string | null
          updated_by: string | null
        }
        Insert: {
          canonical_url?: string | null
          created_at?: string | null
          description?: string | null
          id?: string
          keywords?: string | null
          og_description?: string | null
          og_image?: string | null
          og_title?: string | null
          page_path: string
          robots?: string | null
          title?: string | null
          updated_at?: string | null
          updated_by?: string | null
        }
        Update: {
          canonical_url?: string | null
          created_at?: string | null
          description?: string | null
          id?: string
          keywords?: string | null
          og_description?: string | null
          og_image?: string | null
          og_title?: string | null
          page_path?: string
          robots?: string | null
          title?: string | null
          updated_at?: string | null
          updated_by?: string | null
        }
        Relationships: []
      }
      tourism: {
        Row: {
          created_at: string
          description: string | null
          facilities: string[] | null
          id: string
          image_url: string | null
          is_active: boolean
          location_lat: number | null
          location_lng: number | null
          name: string
          sosmed_link: string | null
          view_count: number
          village_id: string
          wa_link: string | null
        }
        Insert: {
          created_at?: string
          description?: string | null
          facilities?: string[] | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          location_lat?: number | null
          location_lng?: number | null
          name: string
          sosmed_link?: string | null
          view_count?: number
          village_id: string
          wa_link?: string | null
        }
        Update: {
          created_at?: string
          description?: string | null
          facilities?: string[] | null
          id?: string
          image_url?: string | null
          is_active?: boolean
          location_lat?: number | null
          location_lng?: number | null
          name?: string
          sosmed_link?: string | null
          view_count?: number
          village_id?: string
          wa_link?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tourism_village_id_fkey"
            columns: ["village_id"]
            isOneToOne: false
            referencedRelation: "villages"
            referencedColumns: ["id"]
          },
        ]
      }
      trade_groups: {
        Row: {
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          monthly_fee: number
          name: string
          updated_at: string
          verifikator_id: string
          village_id: string | null
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          monthly_fee?: number
          name: string
          updated_at?: string
          verifikator_id: string
          village_id?: string | null
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          monthly_fee?: number
          name?: string
          updated_at?: string
          verifikator_id?: string
          village_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "trade_groups_village_id_fkey"
            columns: ["village_id"]
            isOneToOne: false
            referencedRelation: "villages"
            referencedColumns: ["id"]
          },
        ]
      }
      transaction_packages: {
        Row: {
          classification_price: string
          created_at: string
          description: string | null
          group_commission_percent: number
          id: string
          is_active: boolean
          name: string
          price_per_transaction: number
          total_credits: number
          transaction_quota: number
          updated_at: string
          validity_days: number
        }
        Insert: {
          classification_price: string
          created_at?: string
          description?: string | null
          group_commission_percent?: number
          id?: string
          is_active?: boolean
          name: string
          price_per_transaction?: number
          total_credits?: number
          transaction_quota?: number
          updated_at?: string
          validity_days?: number
        }
        Update: {
          classification_price?: string
          created_at?: string
          description?: string | null
          group_commission_percent?: number
          id?: string
          is_active?: boolean
          name?: string
          price_per_transaction?: number
          total_credits?: number
          transaction_quota?: number
          updated_at?: string
          validity_days?: number
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      user_villages: {
        Row: {
          created_at: string | null
          id: string
          role: string | null
          user_id: string
          village_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          role?: string | null
          user_id: string
          village_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          role?: string | null
          user_id?: string
          village_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_villages_village_id_fkey"
            columns: ["village_id"]
            isOneToOne: false
            referencedRelation: "villages"
            referencedColumns: ["id"]
          },
        ]
      }
      verifikator_codes: {
        Row: {
          code: string
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          max_usage: number | null
          trade_group: string
          usage_count: number
          verifikator_id: string
        }
        Insert: {
          code: string
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          max_usage?: number | null
          trade_group: string
          usage_count?: number
          verifikator_id: string
        }
        Update: {
          code?: string
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          max_usage?: number | null
          trade_group?: string
          usage_count?: number
          verifikator_id?: string
        }
        Relationships: []
      }
      verifikator_earnings: {
        Row: {
          commission_amount: number
          commission_percent: number
          created_at: string
          id: string
          merchant_id: string
          package_amount: number
          package_id: string
          paid_at: string | null
          status: string
          subscription_id: string
          verifikator_id: string
        }
        Insert: {
          commission_amount: number
          commission_percent: number
          created_at?: string
          id?: string
          merchant_id: string
          package_amount: number
          package_id: string
          paid_at?: string | null
          status?: string
          subscription_id: string
          verifikator_id: string
        }
        Update: {
          commission_amount?: number
          commission_percent?: number
          created_at?: string
          id?: string
          merchant_id?: string
          package_amount?: number
          package_id?: string
          paid_at?: string | null
          status?: string
          subscription_id?: string
          verifikator_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "verifikator_earnings_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "verifikator_earnings_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "verifikator_earnings_package_id_fkey"
            columns: ["package_id"]
            isOneToOne: false
            referencedRelation: "transaction_packages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "verifikator_earnings_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "merchant_subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      verifikator_withdrawals: {
        Row: {
          account_holder: string
          account_number: string
          admin_notes: string | null
          amount: number
          bank_name: string
          created_at: string
          id: string
          processed_at: string | null
          processed_by: string | null
          proof_image_url: string | null
          status: string
          updated_at: string
          verifikator_id: string
        }
        Insert: {
          account_holder: string
          account_number: string
          admin_notes?: string | null
          amount: number
          bank_name: string
          created_at?: string
          id?: string
          processed_at?: string | null
          processed_by?: string | null
          proof_image_url?: string | null
          status?: string
          updated_at?: string
          verifikator_id: string
        }
        Update: {
          account_holder?: string
          account_number?: string
          admin_notes?: string | null
          amount?: number
          bank_name?: string
          created_at?: string
          id?: string
          processed_at?: string | null
          processed_by?: string | null
          proof_image_url?: string | null
          status?: string
          updated_at?: string
          verifikator_id?: string
        }
        Relationships: []
      }
      villages: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          contact_email: string | null
          contact_name: string | null
          contact_phone: string | null
          created_at: string
          village_category: string | null
          description: string | null
          district: string
          id: string
          image_url: string | null
          is_active: boolean
          location_lat: number | null
          location_lng: number | null
          name: string
          province: string | null
          regency: string
          registered_at: string | null
          registration_status: string
          rejection_reason: string | null
          subdistrict: string | null
          updated_at: string | null
          user_id: string | null
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          contact_email?: string | null
          contact_name?: string | null
          contact_phone?: string | null
          created_at?: string
          village_category?: string | null
          description?: string | null
          district: string
          id?: string
          image_url?: string | null
          is_active?: boolean
          location_lat?: number | null
          location_lng?: number | null
          name: string
          province?: string | null
          regency: string
          registered_at?: string | null
          registration_status?: string
          rejection_reason?: string | null
          subdistrict?: string | null
          updated_at?: string | null
          user_id?: string | null
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          contact_email?: string | null
          contact_name?: string | null
          contact_phone?: string | null
          created_at?: string
          village_category?: string | null
          description?: string | null
          district?: string
          id?: string
          image_url?: string | null
          is_active?: boolean
          location_lat?: number | null
          location_lng?: number | null
          name?: string
          province?: string | null
          regency?: string
          registered_at?: string | null
          registration_status?: string
          rejection_reason?: string | null
          subdistrict?: string | null
          updated_at?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      voucher_usages: {
        Row: {
          discount_amount: number
          id: string
          order_id: string | null
          used_at: string | null
          user_id: string
          voucher_id: string
        }
        Insert: {
          discount_amount?: number
          id?: string
          order_id?: string | null
          used_at?: string | null
          user_id: string
          voucher_id: string
        }
        Update: {
          discount_amount?: number
          id?: string
          order_id?: string | null
          used_at?: string | null
          user_id?: string
          voucher_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "voucher_usages_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "voucher_usages_voucher_id_fkey"
            columns: ["voucher_id"]
            isOneToOne: false
            referencedRelation: "vouchers"
            referencedColumns: ["id"]
          },
        ]
      }
      vouchers: {
        Row: {
          code: string
          created_at: string | null
          created_by: string | null
          description: string | null
          discount_type: string
          discount_value: number
          end_date: string | null
          id: string
          is_active: boolean | null
          max_discount: number | null
          merchant_id: string | null
          min_order_amount: number | null
          name: string
          start_date: string
          updated_at: string | null
          usage_limit: number | null
          used_count: number | null
        }
        Insert: {
          code: string
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          discount_type?: string
          discount_value?: number
          end_date?: string | null
          id?: string
          is_active?: boolean | null
          max_discount?: number | null
          merchant_id?: string | null
          min_order_amount?: number | null
          name: string
          start_date?: string
          updated_at?: string | null
          usage_limit?: number | null
          used_count?: number | null
        }
        Update: {
          code?: string
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          discount_type?: string
          discount_value?: number
          end_date?: string | null
          id?: string
          is_active?: boolean | null
          max_discount?: number | null
          merchant_id?: string | null
          min_order_amount?: number | null
          name?: string
          start_date?: string
          updated_at?: string | null
          usage_limit?: number | null
          used_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "vouchers_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vouchers_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
        ]
      }
      wishlists: {
        Row: {
          created_at: string
          id: string
          product_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          product_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          product_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "wishlists_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      withdrawal_requests: {
        Row: {
          account_holder: string
          account_number: string
          admin_notes: string | null
          amount: number
          bank_name: string
          created_at: string | null
          id: string
          merchant_id: string
          processed_at: string | null
          processed_by: string | null
          status: string
          updated_at: string | null
        }
        Insert: {
          account_holder: string
          account_number: string
          admin_notes?: string | null
          amount: number
          bank_name: string
          created_at?: string | null
          id?: string
          merchant_id: string
          processed_at?: string | null
          processed_by?: string | null
          status?: string
          updated_at?: string | null
        }
        Update: {
          account_holder?: string
          account_number?: string
          admin_notes?: string | null
          amount?: number
          bank_name?: string
          created_at?: string | null
          id?: string
          merchant_id?: string
          processed_at?: string | null
          processed_by?: string | null
          status?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "withdrawal_requests_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "withdrawal_requests_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "public_merchants"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      public_couriers: {
        Row: {
          current_lat_approx: number | null
          current_lng_approx: number | null
          first_name: string | null
          id: string | null
          is_available: boolean | null
          is_online: boolean | null
          last_location_update: string | null
          name: string | null
          phone_masked: string | null
          photo_url: string | null
          status: string | null
          vehicle_type: string | null
          village_id: string | null
        }
        Insert: {
          current_lat_approx?: never
          current_lng_approx?: never
          first_name?: never
          id?: string | null
          is_available?: boolean | null
          is_online?: never
          last_location_update?: string | null
          name?: string | null
          phone_masked?: never
          photo_url?: string | null
          status?: string | null
          vehicle_type?: string | null
          village_id?: string | null
        }
        Update: {
          current_lat_approx?: never
          current_lng_approx?: never
          first_name?: never
          id?: string | null
          is_available?: boolean | null
          is_online?: never
          last_location_update?: string | null
          name?: string | null
          phone_masked?: never
          photo_url?: string | null
          status?: string | null
          vehicle_type?: string | null
          village_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "couriers_village_id_fkey"
            columns: ["village_id"]
            isOneToOne: false
            referencedRelation: "villages"
            referencedColumns: ["id"]
          },
        ]
      }
      public_merchants: {
        Row: {
          badge: string | null
          business_category: string | null
          business_description: string | null
          city: string | null
          close_time: string | null
          district: string | null
          id: string | null
          image_url: string | null
          is_open: boolean | null
          is_verified: boolean | null
          location_lat_approx: number | null
          location_lng_approx: number | null
          name: string | null
          open_time: string | null
          order_mode: string | null
          phone_masked: string | null
          province: string | null
          rating_avg: number | null
          rating_count: number | null
          village_id: string | null
        }
        Insert: {
          badge?: string | null
          business_category?: string | null
          business_description?: string | null
          city?: string | null
          close_time?: string | null
          district?: string | null
          id?: string | null
          image_url?: string | null
          is_open?: boolean | null
          is_verified?: boolean | null
          location_lat_approx?: never
          location_lng_approx?: never
          name?: string | null
          open_time?: string | null
          order_mode?: string | null
          phone_masked?: never
          province?: string | null
          rating_avg?: number | null
          rating_count?: number | null
          village_id?: string | null
        }
        Update: {
          badge?: string | null
          business_category?: string | null
          business_description?: string | null
          city?: string | null
          close_time?: string | null
          district?: string | null
          id?: string | null
          image_url?: string | null
          is_open?: boolean | null
          is_verified?: boolean | null
          location_lat_approx?: never
          location_lng_approx?: never
          name?: string | null
          open_time?: string | null
          order_mode?: string | null
          phone_masked?: never
          province?: string | null
          rating_avg?: number | null
          rating_count?: number | null
          village_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "merchants_village_id_fkey"
            columns: ["village_id"]
            isOneToOne: false
            referencedRelation: "villages"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      get_public_site_settings: {
        Args: Record<string, never>
        Returns: { key: string; value: Json; category: string | null }[]
      }
      admin_replace_role_page_access: {
        Args: {
          p_page_paths: string[]
          p_role: Database["public"]["Enums"]["app_role"]
        }
        Returns: {
          created_at: string
          page_path: string
          role: Database["public"]["Enums"]["app_role"]
          updated_by: string | null
        }[]
      }
      admin_replace_user_roles: {
        Args: {
          p_roles: Database["public"]["Enums"]["app_role"][]
          p_target_user_id: string
        }
        Returns: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }[]
      }
      get_push_delivery_hourly_stats: {
        Args: { p_since: string; p_until: string }
        Returns: { attempt_count: number; hour_bucket: string; status: string }[]
      }
      admin_create_merchant_atomic: {
        Args: { p_category_ids: string[]; p_merchant: Json; p_schedule: Json }
        Returns: string
      }
      create_ride_request_with_landmark: {
        Args: {
          p_destination_address: string
          p_destination_lat: number
          p_destination_lng: number
          p_pickup_address: string
          p_pickup_landmark: string
          p_pickup_lat: number
          p_pickup_lng: number
        }
        Returns: string
      }
      accept_ride: {
        Args: { p_courier_id: string; p_ride_id: string }
        Returns: boolean
      }
      apply_voucher: {
        Args: {
          p_code: string
          p_merchant_id?: string
          p_order_total: number
          p_user_id: string
        }
        Returns: Json
      }
      approve_quota_subscription: {
        Args: { p_admin_notes?: string; p_subscription_id: string }
        Returns: Json
      }
      auto_cancel_pending_orders: { Args: never; Returns: undefined }
      auto_complete_delivered_orders: { Args: never; Returns: number }
      calculate_quota_cost: {
        Args: { p_product_price: number }
        Returns: number
      }
      check_cod_eligibility: {
        Args: {
          p_buyer_id: string
          p_distance_km?: number
          p_merchant_id: string
          p_total_amount: number
        }
        Returns: Json
      }
      check_merchant_quota: { Args: { p_merchant_id: string }; Returns: Json }
      check_rate_limit: {
        Args: {
          p_action: string
          p_identifier: string
          p_max_requests?: number
          p_window_seconds?: number
        }
        Returns: Json
      }
      cleanup_expired_chats: { Args: never; Returns: undefined }
      complete_manual_refund_settlement: {
        Args: {
          p_evidence_path: string
          p_provider_amount: number
          p_provider_reference: string
          p_settlement_id: string
        }
        Returns: Json
      }
      create_verifikator_trade_group: {
        Args: {
          p_code: string
          p_description?: string | null
          p_monthly_fee?: number
          p_name: string
        }
        Returns: string
      }
      decrement_stock: {
        Args: { p_product_id: string; p_quantity: number }
        Returns: undefined
      }
      deduct_merchant_quota: {
        Args: { p_credits: number; p_merchant_id: string }
        Returns: boolean
      }
      generate_merchant_slug: {
        Args: { merchant_name: string }
        Returns: string
      }
      generate_monthly_kas: {
        Args: { p_group_id: string; p_month: number; p_year: number }
        Returns: number
      }
      get_quota_cost: { Args: { product_price: number }; Returns: number }
      get_user_courier_id: { Args: never; Returns: string }
      get_user_merchant_id: { Args: never; Returns: string }
      get_user_roles: { Args: { _user_id: string }; Returns: string[] }
      has_any_role: {
        Args: {
          _roles: Database["public"]["Enums"]["app_role"][]
          _user_id: string
        }
        Returns: boolean
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      increment_product_view: {
        Args: { product_id: string }
        Returns: undefined
      }
      get_merchant_product_favorite_counts: {
        Args: { p_merchant_id: string }
        Returns: {
          product_id: string
          favorite_count: number
        }[]
      }
      is_admin: { Args: never; Returns: boolean }
      is_admin_desa: { Args: never; Returns: boolean }
      is_chat_participant: {
        Args: { p_chat_type: string; p_order_id: string; user_uuid: string }
        Returns: boolean
      }
      is_courier: { Args: never; Returns: boolean }
      is_courier_owner: {
        Args: { _courier_id: string; _user_id: string }
        Returns: boolean
      }
      is_merchant: { Args: never; Returns: boolean }
      is_order_courier: { Args: { _order_id: string }; Returns: boolean }
      is_order_merchant:
        | { Args: { _order_id: string }; Returns: boolean }
        | { Args: { _merchant_id: string; _user_id: string }; Returns: boolean }
      merchant_order_summary: {
        Args: { p_merchant_id: string }
        Returns: {
          completed_orders: number
          new_orders: number
          processed_orders: number
          shipping_orders: number
          total_orders: number
          total_revenue: number
        }[]
      }
      is_verifikator: { Args: never; Returns: boolean }
      process_verifikator_withdrawal: {
        Args: {
          p_admin_notes?: string
          p_status: string
          p_withdrawal_id: string
        }
        Returns: boolean
      }
      reject_quota_subscription: {
        Args: { p_admin_notes: string; p_subscription_id: string }
        Returns: Json
      }
      send_notification: {
        Args: {
          p_link?: string
          p_message: string
          p_title: string
          p_type?: string
          p_user_id: string
        }
        Returns: string
      }
      save_merchant_operating_hours_atomic: {
        Args: { p_merchant_id: string; p_schedule: Json }
        Returns: undefined
      }
      update_cod_trust_score: {
        Args: { p_buyer_id: string; p_success: boolean }
        Returns: undefined
      }
      use_merchant_quota: { Args: { p_merchant_id: string }; Returns: boolean }
    }
    Enums: {
      app_role:
        | "admin"
        | "super_admin"
        | "buyer"
        | "verifikator"
        | "merchant"
        | "courier"
        | "admin_desa"
        | "service_provider"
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
      app_role: [
        "admin",
        "super_admin",
        "buyer",
        "verifikator",
        "merchant",
        "courier",
        "admin_desa",
        "service_provider",
      ],
    },
  },
} as const
