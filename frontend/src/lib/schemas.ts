import { z } from "zod";

// Mirrors the backend password policy so users get feedback before submitting.
export const passwordRule = z
  .string()
  .min(10, "Use at least 10 characters")
  .max(128)
  .refine((v) => /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v), "Mix upper and lower case letters and a digit");

export const registerSchema = z.object({
  full_name: z.string().trim().min(1, "Enter your name").max(120),
  email: z.email("Enter a valid email address"),
  password: passwordRule,
  organization_name: z.string().trim().min(2, "Name your organization").max(120),
});
