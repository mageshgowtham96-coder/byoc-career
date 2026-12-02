import { test, expect } from '@playwright/test';

test('first-run account creation, language selection, resume navigation, and logout', async ({ page }) => {
 let geminiCalls=0;
 await page.route('**/generativelanguage.googleapis.com/**',route=>{geminiCalls++;return route.abort();});
 await page.goto('/');
 await expect(page.getByText('BYOC',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Log In',exact:true}).first()).toBeVisible();
 await expect(page.getByRole('button',{name:'Create Account',exact:true}).first()).toBeVisible();

 const language=page.getByRole('button',{name:'Language'});
 await expect(language).toBeVisible();
 await language.click();
 await page.getByRole('menuitem',{name:'தமிழ்'}).click();
 await expect(page.getByText('உங்கள் தொழிலை நீங்களே உருவாக்குங்கள்')).toBeVisible();
 await language.click();
 await page.getByRole('menuitem',{name:'English'}).click();

 await page.getByPlaceholder('Your full name').fill('E2E Candidate');
 await page.getByPlaceholder('you@domain.com').fill('e2e@example.test');
 await page.getByPlaceholder('Create a password').fill('E2E-test-password-123');
 await expect(page.getByRole('link',{name:/Get your free Gemini API Key from Google AI Studio/})).toHaveAttribute('href','https://aistudio.google.com/apikey');
 await page.getByRole('button',{name:'Create Account',exact:true}).last().click();

 await expect(page.getByText(/Recovery code created|Emergency Recovery Phrase Generated/)).toBeVisible({timeout:30_000});
 const recoveryCodeLocator=page.getByRole('status',{name:'Recovery code'});
 await expect(recoveryCodeLocator).toBeVisible({timeout:30_000});
 const recoveryCode=(await recoveryCodeLocator.textContent())?.trim() ?? '';
 expect(recoveryCode).toBeTruthy();
 await page.getByRole('button',{name:/I saved my recovery code/}).click();
 await expect(page.getByRole('button',{name:'My Resume',exact:true})).toBeVisible({timeout:30_000});
 await expect(page.getByRole('button',{name:'Find Jobs',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Tracker',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'My Resume',exact:true}).click();
 const resumeUpload = page.getByLabel('Upload resume file');
 await expect(resumeUpload).toBeVisible();
 await expect(resumeUpload).toBeEnabled();
 await expect(page.getByRole('tab',{name:'Master Resume'})).toHaveCount(0);
 await expect(page.getByRole('tab',{name:'Tailored for Job'})).toHaveCount(0);
 const resumeUpload = page.getByLabel('Upload resume file');
 await resumeUpload.setInputFiles({name:'empty.pdf',mimeType:'application/pdf',buffer:Buffer.alloc(0)});
 await expect(page.getByText(/uploaded file is empty \(0 bytes\)/i)).toBeVisible({timeout:10_000});
 await resumeUpload.setInputFiles({name:'oversized.pdf',mimeType:'application/pdf',buffer:Buffer.alloc(10*1024*1024+1)});
 await expect(page.getByText(/File size exceeds the 10MB limit/i)).toBeVisible({timeout:10_000});
 await page.getByRole('button',{name:'Log Out'}).click();
 await expect(page.getByPlaceholder('Enter your password')).toBeVisible();
 await expect(page.getByText('E2E Candidate',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Create Account',exact:true})).toHaveCount(0);
 const separateAccount=page.getByRole('button',{name:'Create a separate account',exact:true});
 await expect(separateAccount).toBeVisible();
 await separateAccount.click();
 await expect(page.getByText('Create a new account on this device?')).toBeVisible();
 await page.getByRole('button',{name:'Cancel'}).click();
 for(let attempt=0;attempt<3;attempt++){
  await page.getByPlaceholder('Enter your password').fill('incorrect-password');
  await page.getByRole('button',{name:'Log In'}).last().click();
  if(attempt<2) await expect(page.getByText(/Incorrect password/i)).toBeVisible();
 }
 await expect(page.getByRole('button',{name:/Try again in/})).toBeDisabled();
 await expect(page.getByRole('alert').filter({hasText:/Too many incorrect password attempts/i})).toBeVisible();
 await page.getByRole('button',{name:'Forgot password?'}).click();
 await page.getByPlaceholder('Enter your recovery code').fill(recoveryCode);
 await page.getByPlaceholder('Create a new password').fill('Recovered-password-123');
 await page.getByRole('button',{name:/Recover account and set a new password/}).click();
 await expect(page.getByRole('button',{name:'Find Jobs',exact:true})).toBeVisible({timeout:30_000});
 await page.getByRole('button',{name:'Log Out'}).click();
 await expect(page.getByPlaceholder('Enter your password')).toBeVisible();
 await page.getByPlaceholder('Enter your password').fill('Recovered-password-123');
 await page.getByRole('button',{name:'Log In'}).last().click();
 await expect(page.getByRole('button',{name:'Find Jobs',exact:true})).toBeVisible({timeout:30_000});
 await page.getByRole('button',{name:'Find Jobs',exact:true}).click();
 const roleInput=page.getByPlaceholder('Enter job title');
 await roleInput.fill('Fr');
 await expect(page.getByText(/Fraud Risk Analyst/i).first()).toBeVisible({timeout:5_000});
 expect(geminiCalls).toBe(0);
});
