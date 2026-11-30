import { makeSignupHandler } from "@/lib/signupRequest";

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };

export default makeSignupHandler("landing");
