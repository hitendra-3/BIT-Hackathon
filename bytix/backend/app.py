# app.py
import os
import random
import smtplib
import datetime
from email.mime.text import MIMEText
from dotenv import load_dotenv
from flask import Flask, request, jsonify
from flask_cors import CORS
from supabase import create_client, Client
import bcrypt
import traceback

# load environment
load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_KEY")
SMTP_HOST = os.getenv("SMTP_HOST")
SMTP_PORT = int(os.getenv("SMTP_PORT", 587))
SMTP_USER = os.getenv("SMTP_USER")
SMTP_PASS = os.getenv("SMTP_PASS")
OTP_EXPIRY_MINUTES = int(os.getenv("OTP_EXPIRY_MINUTES", "10"))

if not SUPABASE_URL or not SUPABASE_KEY:
    raise RuntimeError("Set SUPABASE_URL and SUPABASE_KEY in .env")

# Supabase client
supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)

app = Flask(__name__)
CORS(app, supports_credentials=True)


def send_email(to_email: str, subject: str, body: str):
    """
    Send a simple plain-text email using SMTP. Uses STARTTLS.
    Make sure SMTP_USER and SMTP_PASS are valid.
    """
    if not SMTP_HOST or not SMTP_USER or not SMTP_PASS:
        raise RuntimeError("SMTP settings are not configured in .env")

    msg = MIMEText(body)
    msg["Subject"] = subject
    msg["From"] = SMTP_USER
    msg["To"] = to_email

    server = smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=30)
    server.starttls()
    server.login(SMTP_USER, SMTP_PASS)
    server.sendmail(SMTP_USER, [to_email], msg.as_string())
    server.quit()


def generate_otp():
    return "%06d" % random.randint(0, 999999)


# -----------------------
# Routes
# -----------------------

@app.route("/register", methods=["POST"])
def register():
    """
    Register endpoint.
    For role 'user' -> immediate registration (no OTP, auto-approved).
    For roles 'doctor', 'lab', 'medicine' -> send OTP, mark is_email_verified=false and is_approved=false.
    Expected JSON:
    {
      "role": "user" | "doctor" | "lab" | "medicine",
      "username": "...",
      "email": "...",
      "password": "...",
      "confirm_password": "...",
      // optional for org accounts:
      "org_name": "...",
      "org_id": "..."
    }
    """
    try:
        data = request.get_json(silent=True)
        if not data:
            return jsonify({"error": "Invalid JSON. Add Content-Type: application/json"}), 400

        role = (data.get("role") or "user").strip().lower()
        username = (data.get("username") or "").strip()
        email = (data.get("email") or "").strip().lower()
        password = data.get("password")
        confirm_password = data.get("confirm_password")
        org_name = data.get("org_name")
        org_id = data.get("org_id")

        if not username or not email or not password or not confirm_password:
            return jsonify({"error": "Missing required fields"}), 400
        if password != confirm_password:
            return jsonify({"error": "Passwords do not match"}), 400

        # check existing user
        r = supabase.table("users").select("id").eq("email", email).execute()
        if r.data and len(r.data) > 0:
            return jsonify({"error": "Email already registered"}), 400

        pw_hash = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()

        if role in ["doctor", "lab", "medicine"]:
            otp = generate_otp()
            otp_expires = (datetime.datetime.utcnow() + datetime.timedelta(minutes=OTP_EXPIRY_MINUTES)).isoformat()
            payload = {
                "username": username,
                "email": email,
                "password_hash": pw_hash,
                "role": role,
                "org_name": org_name,
                "org_id": org_id,
                "is_approved": False,
                "is_email_verified": False,
                "otp": otp,
                "otp_expires": otp_expires
            }
            supabase.table("users").insert(payload).execute()
            # send email (may raise)
            try:
                send_email(email, "Your OTP for registration", f"Your OTP is: {otp}\nIt expires in {OTP_EXPIRY_MINUTES} minutes.")
            except Exception as e:
                # Best-effort: we keep the inserted row (you could delete it), but inform the client.
                return jsonify({"error": "Failed to send OTP email", "detail": str(e)}), 500

            return jsonify({"message": "OTP sent to email. Verify to complete registration."}), 200
        else:
            # normal user or admin creation (admin manual)
            payload = {
                "username": username,
                "email": email,
                "password_hash": pw_hash,
                "role": "user",
                "is_approved": True,
                "is_email_verified": True
            }
            supabase.table("users").insert(payload).execute()
            return jsonify({"message": "User registered successfully. You can login now."}), 201

    except Exception as e:
        return jsonify({"error": "Server error", "detail": str(e)}), 500


@app.route("/verify-otp", methods=["POST"])
def verify_otp():
    """
    Verify OTP endpoint.
    Expected JSON:
    {
      "email": "user@example.com",
      "otp": "123456"
    }
    """
    try:
        data = request.get_json(silent=True)
        if not data:
            return jsonify({"error": "Invalid JSON. Add Content-Type: application/json"}), 400

        email = (data.get("email") or "").strip().lower()
        otp_supplied = str(data.get("otp") or "").strip()

        if not email or not otp_supplied:
            return jsonify({"error": "Missing fields"}), 400

        r = supabase.table("users").select("*").eq("email", email).execute()
        if not r.data or len(r.data) == 0:
            return jsonify({"error": "User not found"}), 404

        user = r.data[0]

        if user.get("is_email_verified"):
            return jsonify({"message": "Email already verified. Wait for admin approval."}), 200

        otp_db = user.get("otp")
        if otp_db is None:
            return jsonify({"error": "OTP not found. Register again."}), 400

        if str(otp_db).strip() != otp_supplied:
            return jsonify({"error": "Invalid OTP"}), 400

        # Check expiry
        expires = user.get("otp_expires")
        if expires:
            # try parsing several common formats
            parsed = None
            try:
                parsed = datetime.datetime.fromisoformat(expires)
            except Exception:
                try:
                    parsed = datetime.datetime.strptime(expires.split(".")[0], "%Y-%m-%d %H:%M:%S%z")
                except Exception:
                    try:
                        parsed = datetime.datetime.strptime(expires.split(".")[0], "%Y-%m-%d %H:%M:%S")
                        parsed = parsed.replace(tzinfo=datetime.timezone.utc)
                    except Exception:
                        parsed = None

            if parsed:
                if parsed.tzinfo is None:
                    parsed = parsed.replace(tzinfo=datetime.timezone.utc)
                now = datetime.datetime.utcnow().replace(tzinfo=datetime.timezone.utc)
                if now > parsed:
                    return jsonify({"error": "OTP expired"}), 400

        # mark verified and clear otp fields
        supabase.table("users").update({
            "is_email_verified": True,
            "otp": None,
            "otp_expires": None
        }).eq("email", email).execute()

        return jsonify({"message": "Email verified. Wait for admin approval."}), 200

    except Exception as e:
        traceback.print_exc()
        return jsonify({"error": "Server error", "detail": str(e)}), 500


@app.route("/login", methods=["POST"])
def login():
    """
    Login endpoint
    Expected:
      { "email": "...", "password": "..." }
    """
    try:
        data = request.get_json(silent=True)
        if not data:
            return jsonify({"error": "Invalid JSON. Add Content-Type: application/json"}), 400

        email = (data.get("email") or "").strip().lower()
        password = data.get("password")

        if not email or not password:
            return jsonify({"error": "Missing fields"}), 400

        r = supabase.table("users").select("*").eq("email", email).execute()
        if not r.data or len(r.data) == 0:
            return jsonify({"error": "Invalid credentials"}), 401

        user = r.data[0]
        pw_hash = user.get("password_hash")
        if not pw_hash or not bcrypt.checkpw(password.encode(), pw_hash.encode()):
            return jsonify({"error": "Invalid credentials"}), 401

        role = user.get("role")

        # For doctor/lab/medicine, require email verified and admin approval
        if role in ["doctor", "lab", "medicine"]:
            if not user.get("is_email_verified"):
                return jsonify({"error": "Email not verified. Please verify OTP."}), 403
            if not user.get("is_approved"):
                return jsonify({"error": "Account pending admin approval."}), 403

        return jsonify({
            "message": "Login successful",
            "user": {
                "id": user.get("id"),
                "username": user.get("username"),
                "email": user.get("email"),
                "role": role
            }
        }), 200

    except Exception as e:
        traceback.print_exc()
        return jsonify({"error": "Server error", "detail": str(e)}), 500


# Admin endpoints (not protected in this example - in production add authentication)
@app.route("/admin/pending", methods=["GET"])
def admin_pending():
    try:
        r = supabase.table("users").select("*").in_("role", ["doctor", "lab", "medicine"]).eq("is_approved", False).execute()
        return jsonify({"pending": r.data}), 200
    except Exception as e:
        traceback.print_exc()
        return jsonify({"error": "Server error", "detail": str(e)}), 500


@app.route("/admin/approve", methods=["POST"])
def admin_approve():
    """
    Approve or reject a pending account.
    Body: { "email": "user@example.com", "approve": true }
    """
    try:
        data = request.get_json(silent=True)
        if not data:
            return jsonify({"error": "Invalid JSON. Add Content-Type: application/json"}), 400

        email = (data.get("email") or "").strip().lower()
        approve = bool(data.get("approve", True))

        if not email:
            return jsonify({"error": "Missing email"}), 400

        res = supabase.table("users").update({
            "is_approved": approve
        }).eq("email", email).execute()

        if not res.data:
            return jsonify({"error": "User not found"}), 404

        return jsonify({"message": f"User {email} approval set to {approve}"}), 200

    except Exception as e:
        traceback.print_exc()
        return jsonify({"error": "Server error", "detail": str(e)}), 500


# Health check
@app.route("/", methods=["GET"])
def index():
    return jsonify({"message": "Backend running"}), 200


# Print URL map so you can confirm routes are registered
print("=== URL MAP ===")
print(app.url_map)
print("=== END URL MAP ===")

if __name__ == "__main__":
    # Run the app
    app.run(debug=True, host="0.0.0.0", port=5000)
