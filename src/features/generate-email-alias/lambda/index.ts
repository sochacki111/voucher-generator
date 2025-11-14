import {
  APIGatewayProxyEvent,
  APIGatewayProxyResult,
  Context,
} from "aws-lambda";
import chromium from "@sparticuz/chromium";
import puppeteerCore, { Browser, Page } from "puppeteer-core";

// Conditional import for local testing
const isLocal = process.env.LOCAL_TEST?.toLowerCase().trim() === "true" ||
                process.env.LOCAL_TEST === "1";
const puppeteer = isLocal
  ? require("puppeteer")
  : puppeteerCore;

const PROTON_EMAIL = process.env.PROTON_EMAIL!;
const PROTON_PASSWORD = process.env.PROTON_PASSWORD!;
const PROTON_LOGIN_URL =
  "https://pass.proton.me/u/1/share/item/new/alias?filters=eyJzZWFyY2giOiIiLCJzb3J0IjoicmVjZW50IiwidHlwZSI6IioiLCJzZWxlY3RlZFNoYXJlSWQiOm51bGx9";

interface ProtonAliasResponse {
  statusCode: number;
  body: string;
}

const generateRandomTitle = (length: number = 8): string => {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from(
    { length },
    () => chars[Math.floor(Math.random() * chars.length)]
  ).join("");
};

const checkAndCloseModal = async (page: Page): Promise<void> => {
  for (let i = 0; i < 3; i++) {
    try {
      const modalCloseButton = await page.waitForSelector(
        'button[data-testid="modal:close"]',
        { timeout: 5000 }
      );
      if (modalCloseButton) {
        console.log(`Modal detected (attempt ${i + 1}), closing...`);
        await modalCloseButton.click();
        await new Promise(resolve => setTimeout(resolve, 2000));
        console.log("Modal closed");
        return;
      }
    } catch (e) {
      // No modal found on this attempt, continue to next
      console.log(`Modal check attempt ${i + 1}/3: not found`);
    }
  }
  console.log("No modal detected after 3 attempts");
};

export const createProtonAlias = async (): Promise<string> => {
  let browser: Browser | null = null;

  try {
    console.log("Launching browser...");

    const launchOptions = isLocal
      ? {
          headless: false,
          defaultViewport: { width: 1280, height: 720 },
        }
      : {
          args: [
            ...chromium.args,
            '--disable-gpu',
            '--disable-dev-shm-usage',
            '--disable-setuid-sandbox',
            '--no-sandbox',
            '--single-process',
            '--no-zygote'
          ],
          defaultViewport: { width: 1280, height: 720 },
          executablePath: await chromium.executablePath(),
          headless: true,
        };

    browser = await puppeteer.launch(launchOptions);

    const page: Page = await browser.newPage();

    console.log("Navigating to Proton Pass login...");
    await page.goto(PROTON_LOGIN_URL, {
      waitUntil: "networkidle2",
      timeout: 120000,
    });

    // Give React/SPA time to initialize
    await new Promise(resolve => setTimeout(resolve, 3000));

    console.log("Checking if login is required...");

    // Log current URL to see where we landed
    const currentUrl = page.url();
    console.log("Current URL after navigation:", currentUrl);

    const isLoginPage = await page.evaluate(() => {
      const usernameInput = document.querySelector('input[autocomplete="username"]');
      return usernameInput !== null;
    });

    if (isLoginPage) {
      console.log("Login page detected, proceeding with authentication...");

      // Step 1: Enter email/username
      await page.waitForSelector('input[autocomplete="username"]', { timeout: 30000 });
      await page.type('input[autocomplete="username"]', PROTON_EMAIL, { delay: 50 });
      console.log("Email entered");

      // Click "Continue" button
      await page.waitForSelector('button[type="submit"]', { timeout: 10000 });
      await page.click('button[type="submit"]');
      console.log("Clicked Continue button");

      // Step 2: Wait for password field and enter password
      await page.waitForSelector('input[autocomplete="current-password"]', { timeout: 30000 });
      console.log("Password field appeared");
      await page.type('input[autocomplete="current-password"]', PROTON_PASSWORD, { delay: 50 });
      console.log("Password entered");

      // Click "Sign in" button
      await page.waitForSelector('button[type="submit"]', { timeout: 10000 });
      await page.click('button[type="submit"]');
      console.log("Clicked Sign in button");

      console.log("Waiting for redirect after login...");
      await page.waitForNavigation({ waitUntil: "networkidle2", timeout: 120000 });

      // Navigate explicitly to alias creation form
      console.log("Navigating to alias creation form...");
      await page.goto(PROTON_LOGIN_URL, {
        waitUntil: "networkidle2",
        timeout: 120000,
      });

      // Give SPA time to load
      console.log('Waiting for SPA to load...');
      await new Promise(resolve => setTimeout(resolve, 7000));

      const urlAfterLogin = page.url();
      console.log("URL after navigation to form:", urlAfterLogin);
    }

    console.log("Waiting for alias creation form...");

    // Check for modals after login
    await checkAndCloseModal(page);

    // Wait for form to re-render after modal closes
    await new Promise(resolve => setTimeout(resolve, 3000));

    // Use more unique selector
    const inputSelector = 'input[name="name"][placeholder="Untitled"]';
    await page.waitForSelector(inputSelector, {
      timeout: 30000,
      visible: true,
    });

    console.log("Input field found, waiting for it to become interactive...");
    await new Promise(resolve => setTimeout(resolve, 2000));

    const randomTitle = generateRandomTitle();
    console.log(`Generated random title: ${randomTitle}`);

    // Use page.type() which triggers proper React events
    console.log("Typing title into input field...");
    await page.type(inputSelector, randomTitle, { delay: 100 });

    console.log("Title typed, verifying...");
    await new Promise(resolve => setTimeout(resolve, 1000));

    const inputValue = await page.$eval(
      inputSelector,
      (el: HTMLInputElement) => el.value
    );

    console.log(`Input verification: Expected="${randomTitle}", Got="${inputValue}"`);

    if (inputValue !== randomTitle) {
      throw new Error(`Input verification failed. Expected: ${randomTitle}, Got: ${inputValue}`);
    }

    console.log("Title typed and verified successfully");

    console.log("Clicking 'Create alias' button...");

    let clicked = false;

    // Strategy 1: Original selector with increased timeout
    try {
      await page.waitForSelector('button[type="submit"][form="new-alias"]', {
        timeout: 20000,
      });
      await page.click('button[type="submit"][form="new-alias"]');
      clicked = true;
      console.log("Clicked using form attribute selector");
    } catch (e) {
      console.log("Form selector failed, trying text match...");
    }

    // Strategy 2: Find button by text content "Create"
    if (!clicked) {
      clicked = await page.evaluate(() => {
        const buttons = Array.from(document.querySelectorAll('button[type="submit"]'));
        const btn = buttons.find(b => b.textContent?.includes('Create'));
        if (btn) {
          (btn as HTMLButtonElement).click();
          return true;
        }
        return false;
      });
      if (clicked) console.log("Clicked using text content match");
    }

    if (!clicked) {
      throw new Error("Create alias button not found with any selector");
    }

    console.log("Waiting for alias creation...");
    await page.waitForSelector(".pass-value-control--value", { timeout: 30000 });

    const alias = await page.evaluate(() => {
      const element = document.querySelector(".pass-value-control--value");
      return element?.textContent?.trim() || null;
    });

    if (!alias) {
      throw new Error("Failed to extract alias from page");
    }

    console.log(`Successfully created alias: ${alias}`);
    return alias;
  } catch (error) {
    console.error("Error creating Proton alias:", error);
    if (isLocal) {
      console.log("Browser left open for debugging (LOCAL_TEST=true)");
    }
    throw error;
  } finally {
    if (!isLocal && browser) {
      await browser.close();
      console.log("Browser closed");
    }
  }
};

export const handler = async (
  event: APIGatewayProxyEvent,
  context: Context
): Promise<APIGatewayProxyResult> => {
  console.log("Lambda invoked:", {
    requestId: context.awsRequestId,
    eventType: event.requestContext?.requestId,
  });

  try {
    const alias = await createProtonAlias();

    const response: ProtonAliasResponse = {
      statusCode: 200,
      body: JSON.stringify({
        alias,
        requestId: context.awsRequestId,
      }),
    };

    console.log("Success response:", response);
    return response;
  } catch (error) {
    console.error("Handler error:", error);

    return {
      statusCode: 500,
      body: JSON.stringify({
        error: "Failed to create Proton Pass alias",
        message: error instanceof Error ? error.message : "Unknown error",
        requestId: context.awsRequestId,
      }),
    };
  }
};
