export interface LangText {
  en: string;
  hi: string;
}

export interface QuizQuestion {
  id: string;
  quid: string;
  quiz_id?: string;
  subject?: string;
  topic?: string;
  question: LangText;
  option_1: LangText;
  option_2: LangText;
  option_3: LangText;
  option_4: LangText;
  option_5?: LangText | string;
  question_image?: string | LangText;
  option_image_1?: string;
  option_image_2?: string;
  option_image_3?: string;
  option_image_4?: string;
  option_image_5?: string | LangText;
  answer: string;
  solution_text: LangText;
  solution_image?: string | LangText;
  solution_video?: string;
  correct_score: number;
  negative_score: number;
}

export interface QuizSectionObject {
  time_seconds?: number;
  questions: QuizQuestion[];
}

export type QuizSectionValue = QuizQuestion[] | QuizSectionObject;

export interface QuizMeta {
  mathsBestSet?: string;
  englishTopic?: { category: string; topic: string };
  id: string;
  title: string;
  attemptsKey?: string;
  type?: "free" | "paid";
  pkg?: string | string[];
  duration_seconds: number;
  correct_score?: number;
  negative_score?: number;
  section_order?: string[];
  qualifying_sections?: string[];
  optional_subject?: string;
  optional_groups?: string[][];
  section_timers?: Record<string, number>;
}

export interface AssembledQuiz {
  meta: QuizMeta;
  sections: Record<string, QuizSectionValue>;
}

export interface SectionScore {
  score: number;
  total: number;
  correct: number;
  wrong: number;
  unattempted: number;
  timeTaken: number;
}

export interface RankSummary {
  rank: number;
  percentile: string;
  isFirstAttempt?: boolean;
  projectedRank?: number;
  projectedPercentile?: string;
  total: number;
  stateName?: string | null;
  stateRank?: number | null;
  stateProjectedRank?: number | null;
  stateTotal?: number | null;
  statePercentile?: string | null;
  avgScore: number | null;
  avgTime?: number | null;
  avgAcc?: number | null;
  topperScore?: number | null;
  buckets?: Array<{ label: string; count: number }>;
  scorePool?: number[];
}

export interface QuestionStatEntry {
  correct: number;
  wrong: number;
  skip: number;
  opt1?: number;
  opt2?: number;
  opt3?: number;
  opt4?: number;
  avgTime?: number | null;
}

export interface SolutionPaletteGroup {
  key: string;
  name: string;
  status?: "weak" | "moderate" | "strong" | null;
  sub: string;
  items: Array<{
    id: string;
    qNo: number;
    sName: string;
    qIdxInSec: number;
  }>;
}

export interface SolutionPaletteScope {
  title: string;
  kind: "topics" | "questions";
  groups: SolutionPaletteGroup[];
}

export interface TopperEntry {
  name: string;
  score: number;
  timeTaken: number;
  correct: number;
  wrong: number;
  sections: Record<string, Partial<SectionScore>>;
}

export interface StoredAttemptPayload {
  name: string;
  score: number;
  total: number;
  correct: number;
  wrong: number;
  timeTaken: number;
  quizId: string;
  attemptsKey: string;
  sections: Record<string, SectionScore>;
  responseStream: string;
  submittedAt: number;
  atNo: number | null;
  createdAt?: string;
}

export interface StoredResultRecord {
  submitted: true;
  payload: StoredAttemptPayload;
  rankData: RankSummary;
  toppersList: TopperEntry[];
  questionStats?: Record<string, QuestionStatEntry>;
}

export interface UserPass {
  id: string;
  name: string;
  exp: number;
  includes: string[];
}

export interface UserProfile {
  id: string;
  email: string;
  username: string;
  full_name: string;
  mobile?: string;
  state?: string;
  target_exam?: string;
  onboarding_completed?: boolean;
  role: string;
  is_paid: boolean;
  expires_at?: string | null;
  created_at?: string | null;
  passes: UserPass[];
}

export interface PaymentReceipt {
  id: string;
  orderId: string;
  planId?: string;
  planName: string;
  durationDays?: number;
  amount: number;
  status: string;
  utr?: string;
  couponCode?: string;
  originalAmount?: number | null;
  discountAmount?: number | null;
  adminNote?: string;
  createdAt?: string | null;
}

export interface CatalogPackagePlan {
  id: string;
  plan_name: string;
  duration_days: number;
  price_inr: number;
  mrp_inr?: number | null;
  description?: string;
  badge?: string;
  sale_price?: number | null;
  sale_till?: string | null;
  is_active: boolean;
}

export interface BillingUpiInfo {
  upiId: string;
  payeeName: string;
  qrUrl: string;
  promoText: string;
}

export interface BillingPlan {
  id: string;
  package_id: string;
  package_name: string;
  plan_name: string;
  description?: string;
  duration_days: number;
  price_inr: number;
  mrp_inr?: number | null;
  includes: string[];
  badge?: string;
  is_active: boolean;
}

export interface BillingCouponHighlight {
  code: string;
  title: string;
  discount_type: "fixed_price" | "flat" | "percent";
  discount_value: number;
  min_amount: number;
  plan_ids: string[];
}

export interface BillingOrder {
  order_id: string;
  payment_id?: string;
  user_id: string;
  user_email?: string;
  username?: string;
  plan_id: string;
  plan_name: string;
  package_id: string;
  duration_days: number;
  original_amount: number;
  discount_amount: number;
  final_amount: number;
  coupon_code: string;
  upi_id: string;
  utr: string;
  payer_note?: string;
  proof_key?: string;
  status: "pending_verification" | "completed" | "rejected" | "cancelled" | string;
  admin_note?: string;
  verified_by?: string;
  verified_at?: string;
  pass_exp?: string;
  created_at: string;
}

export interface CatalogPackage {
  id: string;
  name: string;
  includes: string[];
  plans: CatalogPackagePlan[];
}

export type TestInterfaceMode = "ediquity" | "tcs";
export type TestRunMode = "cbt" | "practice" | "practice_notimer";
