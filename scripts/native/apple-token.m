#import <Foundation/Foundation.h>
#import <dlfcn.h>
#import <objc/message.h>
#import <objc/runtime.h>

typedef id (*msg_id)(id, SEL);
typedef id (*msg_id_id)(id, SEL, id);
typedef id (*msg_id_id_id)(id, SEL, id, id);
typedef void (*msg_void_id_id)(id, SEL, id, id);
typedef id (*msg_id_double_err)(id, SEL, double, NSError **);

int main(void) {
  @autoreleasepool {
    dlopen("/System/Library/PrivateFrameworks/PodcastsFoundation.framework/PodcastsFoundation", RTLD_LAZY);

    Class Mescal = objc_getClass("AMSMescal");
    Class MescalSession = objc_getClass("AMSMescalSession");
    Class AMSURLRequest = objc_getClass("AMSURLRequest");
    Class URLBag = objc_getClass("IMURLBag");
    if (!Mescal || !MescalSession || !AMSURLRequest || !URLBag) {
      fprintf(stderr, "missing private classes: AMSMescal=%d AMSMescalSession=%d AMSURLRequest=%d IMURLBag=%d\n",
              Mescal != nil, MescalSession != nil, AMSURLRequest != nil, URLBag != nil);
      return 1;
    }

    NSString *storeFront = @"143441-1,42 t:podcasts1";
    NSDateFormatter *formatter = [[NSDateFormatter alloc] init];
    formatter.dateFormat = @"yyyy-MM-dd'T'HH:mm:ss'Z'";
    formatter.timeZone = [NSTimeZone timeZoneWithAbbreviation:@"UTC"];
    NSString *timestamp = [formatter stringFromDate:[NSDate date]];

    NSURL *tokenURL = [NSURL URLWithString:@"https://sf-api-token-service.itunes.apple.com/apiToken"
                                           @"?clientClass=apple&clientId=com.apple.podcasts.macos&os=OS%20X"
                                           @"&osVersion=15.5&productVersion=1.1.0&version=2"];

    id request = ((msg_id_id)objc_msgSend)([AMSURLRequest alloc], sel_registerName("initWithRequest:"),
                                           [NSMutableURLRequest requestWithURL:tokenURL]);
    ((msg_void_id_id)objc_msgSend)(request, sel_registerName("setValue:forHTTPHeaderField:"), timestamp,
                                   @"x-request-timestamp");
    ((msg_void_id_id)objc_msgSend)(request, sel_registerName("setValue:forHTTPHeaderField:"), storeFront,
                                   @"X-Apple-Store-Front");

    NSDictionary *policy = @{
      @"fields" : @[ @"clientId" ],
      @"headers" : @[ @"x-apple-store-front", @"x-apple-client-application", @"x-request-timestamp" ]
    };
    id actionData = ((msg_id_id_id)objc_msgSend)((id)Mescal, sel_registerName("_signedActionDataFromRequest:policy:"),
                                                 request, policy);
    if (!actionData) {
      fprintf(stderr, "_signedActionDataFromRequest:policy: returned nil\n");
      return 1;
    }

    id session = ((msg_id)objc_msgSend)((id)MescalSession, sel_registerName("defaultSession"));
    id bag = ((msg_id)objc_msgSend)([URLBag alloc], sel_registerName("init"));
    id promise = ((msg_id_id_id)objc_msgSend)(session, sel_registerName("signData:bag:"), actionData, bag);

    NSError *signError = nil;
    id signature = ((msg_id_double_err)objc_msgSend)(promise, sel_registerName("resultWithTimeout:error:"), 20.0,
                                                     &signError);
    if (![signature isKindOfClass:[NSData class]]) {
      fprintf(stderr, "signing failed: %s\n", signError ? signError.description.UTF8String : "no result");
      return 1;
    }

    NSMutableURLRequest *signed_ = [NSMutableURLRequest requestWithURL:tokenURL];
    [signed_ setValue:timestamp forHTTPHeaderField:@"x-request-timestamp"];
    [signed_ setValue:storeFront forHTTPHeaderField:@"X-Apple-Store-Front"];
    [signed_ setValue:[(NSData *)signature base64EncodedStringWithOptions:0]
        forHTTPHeaderField:@"X-Apple-ActionSignature"];

    __block int status = 1;
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    [[[NSURLSession sharedSession]
        dataTaskWithRequest:signed_
          completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
            NSInteger code = [(NSHTTPURLResponse *)response statusCode];
            id json = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
            NSString *token = [json isKindOfClass:[NSDictionary class]] ? json[@"token"] : nil;
            if ([token isKindOfClass:[NSString class]] && token.length) {
              printf("%s\n", token.UTF8String);
              status = 0;
            } else {
              fprintf(stderr, "token service: HTTP %ld %s\n", (long)code,
                      error ? error.localizedDescription.UTF8String : "");
            }
            dispatch_semaphore_signal(done);
          }] resume];

    if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 30 * NSEC_PER_SEC)) != 0) {
      fprintf(stderr, "timed out waiting for the token service\n");
      return 1;
    }
    fflush(stdout);
    return status;
  }
}
