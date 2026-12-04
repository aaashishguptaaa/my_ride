import NextAuth from "next-auth"
import Credentials from "next-auth/providers/credentials"
import connectDb from "./lib/db"
import User from "./models/user.model"
import bcrypt from "bcryptjs"
import Google from "next-auth/providers/google"
 
export const { handlers, signIn, signOut, auth } = NextAuth({
  providers: [
    Credentials({
  credentials: {
    email: {
      type: "email",
      label: "Email",
      placeholder: "johndoe@gmail.com",
    },
    password: {
      type: "password",
      label: "Password",
      placeholder: "*****",
    },
  },
 async authorize(credentials, request) {
      if(typeof credentials?.email !== "string" || typeof credentials?.password !== "string"){
        throw Error("missing credentials")
      }
      const email = credentials.email.toLowerCase().trim();
      const password = credentials.password;
      if(!email || !password){
        throw Error("missing credentials")
      }
      await connectDb()
      const user=await User.findOne({email})
      if(!user || !user.password){
        throw Error("Invalid email or password")
      }
      const isMatch=await bcrypt.compare(password,user.password)
      if(!isMatch){
         throw Error("Invalid email or password")
      }
      if(!user.isEmailVerified){
        throw Error("Please verify your email before logging in")
      }
      return {
        id:user._id.toString(),
        name:user.name,
        email:user.email,
        role:user.role
      }
  },
}),
Google({
    clientId:process.env.AUTH_GOOGLE_ID,
    clientSecret:process.env.AUTH_GOOGLE_SECRET
})
  ],
  callbacks:{
    async signIn({user,account}){
      if(account?.provider=="google"){
        if(!user.email) return false
        await connectDb()
        const normalizedEmail = user.email.toLowerCase().trim()
        let dbUser=await User.findOne({email:normalizedEmail})
        if(!dbUser){
            dbUser = await User.create({
                name:user.name,
                email:normalizedEmail,
                role: "user",
                isEmailVerified: true
            })
        } else if (!dbUser.isEmailVerified) {
            // Clear any pending unverified password/OTP so an attacker's pending credentials
            // cannot be activated when the true mailbox owner signs in with Google.
            await User.updateOne(
                { _id: dbUser._id },
                {
                    $set: { isEmailVerified: true, otpAttempts: 0, resetOtpAttempts: 0 },
                    $unset: {
                        password: 1,
                        otp: 1,
                        otpExpiresAt: 1,
                        resetOtp: 1,
                        resetOtpExpiresAt: 1
                    }
                }
            )
            dbUser.isEmailVerified = true
        }
    
        user.id=dbUser._id.toString()
        user.role=dbUser.role
      }

      return true
    },
   async jwt({token,user}){
    if(user){
      token.name=user.name
      token.id=user.id
      token.email=user.email
      token.role=user.role
    }
    if (token?.email) {
      try {
        await connectDb()
        const dbUser = await User.findOne({ email: token.email })
        if (dbUser) {
          token.id = dbUser._id.toString()
          token.role = dbUser.role
          token.name = dbUser.name
        }
      } catch (err) {
        console.error("JWT sync user error:", err)
      }
    }
    return token
   },
   async session ({token,session}){

    if(session.user){
        session.user.name=token.name,
        session.user.id=token.id as string,
        session.user.email=token.email as string,
        session.user.role=token.role as string
    }
    return session
   }

  },
  pages:{
    signIn:"/signin",
    error:"/signin"
  },
  session:{
    strategy:"jwt",
    maxAge:10*24*60*60
  },
  logger:{
    error(error) {
      if (error?.name === "JWTSessionError") {
        console.warn("[auth] Stale or unreadable session cookie ignored; user must sign in again.")
        return
      }
      console.error("[auth][error]", error)
    }
  },
  secret:process.env.AUTH_SECRET
})